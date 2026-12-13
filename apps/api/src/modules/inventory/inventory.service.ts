import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@fables-flow/database';
import type { CreateStockMovementInput, InventoryQuery } from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

const INBOUND_TYPES = new Set([
  'OPENING',
  'PURCHASE_RECEIPT',
  'CUSTOMER_RETURN',
  'ADJUSTMENT_IN',
  'TRANSFER_IN',
]);

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async getOnHand(organizationId: string, query: InventoryQuery) {
    const groups = await this.prisma.stockMovement.groupBy({
      by: ['productId', 'warehouseId', 'movementType'],
      where: {
        organizationId,
        ...(query.productId ? { productId: query.productId } : {}),
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      },
      _sum: { quantity: true },
    });

    const balances = new Map<string, Prisma.Decimal>();
    for (const group of groups) {
      const key = `${group.productId}:${group.warehouseId}`;
      const current = balances.get(key) ?? new Prisma.Decimal(0);
      const amount = group._sum.quantity ?? new Prisma.Decimal(0);
      balances.set(
        key,
        INBOUND_TYPES.has(group.movementType) ? current.plus(amount) : current.minus(amount),
      );
    }

    return Array.from(balances.entries()).map(([key, quantity]) => {
      const [productId, warehouseId] = key.split(':');
      return { productId, warehouseId, quantity: quantity.toFixed(3) };
    });
  }

  async listMovements(organizationId: string, query: InventoryQuery): Promise<unknown> {
    return this.prisma.stockMovement.findMany({
      where: {
        organizationId,
        ...(query.productId ? { productId: query.productId } : {}),
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      },
      include: {
        product: { select: { id: true, sku: true, name: true, unit: true } },
        warehouse: { select: { id: true, code: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async createMovement(
    organizationId: string,
    actorId: string,
    key: string,
    input: CreateStockMovementInput,
  ): Promise<unknown> {
    if (!organizationId) throw new BadRequestException('Organization context is required');
    if (!key || key.length < 8 || key.length > 255) {
      throw new BadRequestException('Idempotency-Key header must contain 8 to 255 characters');
    }

    const operation = 'inventory.movement.create';
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const uniqueWhere = {
      organizationId_actorId_operation_key: { organizationId, actorId, operation, key },
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existing = await tx.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing) {
            if (existing.requestHash !== requestHash) {
              throw new ConflictException('Idempotency key was already used with a different request');
            }
            if (existing.response) return existing.response;
            throw new ConflictException('The original request has no stored response; use a new idempotency key');
          }

          const idempotencyRecord = await tx.idempotencyRecord.create({
            data: { organizationId, actorId, operation, key, requestHash },
          });
          const movement = await this.createMovementInTransaction(tx, organizationId, actorId, input);
          await tx.idempotencyRecord.update({
            where: { id: idempotencyRecord.id },
            data: { response: JSON.parse(JSON.stringify(movement)) },
          });
          return movement;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
          if (attempt < 2) continue;
          throw new ConflictException('Concurrent stock updates prevented this operation. Retry with the same idempotency key.');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const existing = await this.prisma.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing?.requestHash === requestHash && existing.response) return existing.response;
          if (existing && existing.requestHash !== requestHash) {
            throw new ConflictException('Idempotency key was already used with a different request');
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Unable to record stock movement after concurrent updates');
  }

  private async createMovementInTransaction(
    tx: Prisma.TransactionClient,
    organizationId: string,
    actorId: string,
    input: CreateStockMovementInput,
  ): Promise<unknown> {
    return tx.$transaction ? Promise.reject(new Error('Unexpected nested transaction')) : (async () => {
      // Serialize stock changes for the same SKU before checking available quantity.
      // The lock is taken on the tenant-owned product row, then ledger balance is read.
      await tx.$queryRaw`SELECT id FROM products WHERE id = \${input.productId}::uuid AND organization_id = \${organizationId}::uuid FOR UPDATE`;

      const [product, warehouse] = await Promise.all([
        tx.product.findFirst({
          where: { id: input.productId, organizationId, deletedAt: null, isActive: true },
          select: { id: true },
        }),
        tx.warehouse.findFirst({
          where: { id: input.warehouseId, organizationId, isActive: true },
          select: { id: true },
        }),
      ]);
      if (!product) throw new NotFoundException('Product not found or inactive');
      if (!warehouse) throw new NotFoundException('Warehouse not found or inactive');

      const priorMovements = await tx.stockMovement.groupBy({
        by: ['movementType'],
        where: { organizationId, productId: input.productId, warehouseId: input.warehouseId },
        _sum: { quantity: true },
      });
      let available = new Prisma.Decimal(0);
      for (const prior of priorMovements) {
        const amount = prior._sum.quantity ?? new Prisma.Decimal(0);
        available = INBOUND_TYPES.has(prior.movementType)
          ? available.plus(amount)
          : available.minus(amount);
      }
      const outbound = !INBOUND_TYPES.has(input.movementType);
      if (outbound && available.lessThan(input.quantity)) {
        throw new BadRequestException(`Insufficient stock. Available: \${available.toFixed(3)}`);
      }

      const movement = await tx.stockMovement.create({
        data: {
          organizationId,
          productId: input.productId,
          warehouseId: input.warehouseId,
          movementType: input.movementType,
          quantity: input.quantity,
          unitCost: input.unitCost,
          reason: input.reason,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          createdBy: actorId,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          entityName: 'StockMovement',
          entityId: movement.id,
          action: 'CREATE',
          newValues: {
            productId: input.productId,
            warehouseId: input.warehouseId,
            movementType: input.movementType,
            quantity: input.quantity,
            reason: input.reason ?? null,
          },
        },
      });
      return movement;
    })();
  }
}
