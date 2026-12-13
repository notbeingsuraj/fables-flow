import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
    input: CreateStockMovementInput,
  ): Promise<unknown> {
    if (!organizationId) throw new BadRequestException('Organization context is required');

    return this.prisma.$transaction(async (tx) => {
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
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
