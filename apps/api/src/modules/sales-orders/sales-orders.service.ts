import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Prisma } from '@fables-flow/database';
import type {
  CreateSalesOrderInput,
  SalesOrderQuery,
} from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

const INBOUND_MOVEMENTS = new Set([
  'OPENING',
  'PURCHASE_RECEIPT',
  'CUSTOMER_RETURN',
  'ADJUSTMENT_IN',
  'TRANSFER_IN',
]);

type Tx = Prisma.TransactionClient;

@Injectable()
export class SalesOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, query: SalesOrderQuery): Promise<unknown> {
    const where: Prisma.SalesOrderWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.retailerId ? { retailerId: query.retailerId } : {}),
    };
    const [data, totalCount] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: {
          retailer: { select: { id: true, name: true, gstin: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          _count: { select: { lines: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.salesOrder.count({ where }),
    ]);
    return {
      data,
      meta: {
        totalCount,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(totalCount / query.limit),
      },
    };
  }

  async findOne(organizationId: string, id: string): Promise<unknown> {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, organizationId },
      include: {
        retailer: true,
        warehouse: true,
        lines: true,
        reservations: true,
      },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    return order;
  }

  async createDraft(
    organizationId: string,
    actorId: string,
    key: string,
    input: CreateSalesOrderInput,
  ): Promise<unknown> {
    return this.runIdempotent(organizationId, actorId, 'sales-order.create', key, input, async (tx) => {
      const [retailer, warehouse] = await Promise.all([
        tx.retailer.findFirst({
          where: { id: input.retailerId, organizationId, deletedAt: null, status: 'ACTIVE' },
          select: { id: true },
        }),
        tx.warehouse.findFirst({
          where: { id: input.warehouseId, organizationId, isActive: true },
          select: { id: true },
        }),
      ]);
      if (!retailer) throw new NotFoundException('Retailer not found or inactive');
      if (!warehouse) throw new NotFoundException('Warehouse not found or inactive');

      const productIds = [...new Set(input.lines.map((line) => line.productId))];
      const products = await tx.product.findMany({
        where: { organizationId, id: { in: productIds }, deletedAt: null, isActive: true },
      });
      const productById = new Map(products.map((product) => [product.id, product]));
      if (productById.size !== productIds.length) {
        throw new BadRequestException('One or more products do not exist in this organization or are inactive');
      }

      let subtotal = new Prisma.Decimal(0);
      let discountTotal = new Prisma.Decimal(0);
      let taxTotal = new Prisma.Decimal(0);
      const lineData = input.lines.map((line) => {
        const product = productById.get(line.productId);
        if (!product) throw new BadRequestException('Invalid product in order line');
        const unitPrice = new Prisma.Decimal(line.unitPrice ?? product.sellingPrice.toString());
        const quantity = new Prisma.Decimal(line.quantity);
        const gross = unitPrice.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const discount = new Prisma.Decimal(line.discountAmount ?? '0');
        if (discount.greaterThan(gross)) {
          throw new BadRequestException(`Discount cannot exceed line value for SKU ${product.sku}`);
        }
        const taxable = gross.minus(discount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const totalTax = taxable.mul(product.gstRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        let cgst = new Prisma.Decimal(0);
        let sgst = new Prisma.Decimal(0);
        let igst = new Prisma.Decimal(0);
        if (input.taxMode === 'INTRA_STATE') {
          cgst = totalTax.div(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          sgst = totalTax.minus(cgst);
        } else {
          igst = totalTax;
        }
        const lineTotal = taxable.plus(totalTax);
        subtotal = subtotal.plus(gross);
        discountTotal = discountTotal.plus(discount);
        taxTotal = taxTotal.plus(totalTax);
        return {
          organizationId,
          productId: product.id,
          skuSnapshot: product.sku,
          productNameSnapshot: product.name,
          hsnCodeSnapshot: product.hsnCode,
          unitSnapshot: product.unit,
          gstRateSnapshot: product.gstRate,
          unitPrice,
          quantity,
          discountAmount: discount,
          taxableValue: taxable,
          cgstAmount: cgst,
          sgstAmount: sgst,
          igstAmount: igst,
          lineTotal,
        };
      });
      const grandTotal = subtotal.minus(discountTotal).plus(taxTotal);
      const order = await tx.salesOrder.create({
        data: {
          organizationId,
          orderNumber: `SO-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`,
          retailerId: input.retailerId,
          warehouseId: input.warehouseId,
          taxMode: input.taxMode,
          placeOfSupplyStateCode: input.placeOfSupplyStateCode ?? null,
          orderDate: input.orderDate,
          expectedDeliveryAt: input.expectedDeliveryAt,
          notes: input.notes,
          subtotal,
          discountTotal,
          taxTotal,
          grandTotal,
          createdBy: actorId,
        },
      });
      await tx.salesOrderLine.createMany({
        data: lineData.map((line) => ({ ...line, orderId: order.id })),
      });
      const createdOrder = await tx.salesOrder.findFirst({
        where: { id: order.id, organizationId },
        include: { lines: true },
      });
      if (!createdOrder) throw new NotFoundException('Created sales order could not be reloaded');
      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          entityName: 'SalesOrder',
          entityId: order.id,
          action: 'CREATE_DRAFT',
          newValues: {
            orderNumber: order.orderNumber,
            retailerId: order.retailerId,
            warehouseId: order.warehouseId,
            lineCount: createdOrder.lines.length,
            grandTotal: grandTotal.toFixed(2),
          },
        },
      });
      return createdOrder;
    });
  }


  async updateDraft(
    organizationId: string,
    actorId: string,
    id: string,
    key: string,
    input: CreateSalesOrderInput,
  ): Promise<unknown> {
    return this.runIdempotent(
      organizationId,
      actorId,
      'sales-order.update-draft',
      key,
      { id, input },
      async (tx) => {
        // Lock the order so an update cannot race a confirmation or cancellation.
        await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        const existing = await tx.salesOrder.findFirst({
          where: { id, organizationId },
          include: { lines: true },
        });
        if (!existing) throw new NotFoundException('Sales order not found');
        if (existing.status !== 'DRAFT') {
          throw new ConflictException('Only draft sales orders can be edited');
        }

        const [retailer, warehouse] = await Promise.all([
          tx.retailer.findFirst({
            where: { id: input.retailerId, organizationId, deletedAt: null, status: 'ACTIVE' },
            select: { id: true },
          }),
          tx.warehouse.findFirst({
            where: { id: input.warehouseId, organizationId, isActive: true },
            select: { id: true },
          }),
        ]);
        if (!retailer) throw new NotFoundException('Retailer not found or inactive');
        if (!warehouse) throw new NotFoundException('Warehouse not found or inactive');

        const productIds = [...new Set(input.lines.map((line) => line.productId))];
        const products = await tx.product.findMany({
          where: { organizationId, id: { in: productIds }, deletedAt: null, isActive: true },
        });
        const productById = new Map(products.map((product) => [product.id, product]));
        if (productById.size !== productIds.length) {
          throw new BadRequestException('One or more products do not exist in this organization or are inactive');
        }

        let subtotal = new Prisma.Decimal(0);
        let discountTotal = new Prisma.Decimal(0);
        let taxTotal = new Prisma.Decimal(0);
        const lineData = input.lines.map((line) => {
          const product = productById.get(line.productId);
          if (!product) throw new BadRequestException('Invalid product in order line');
          const unitPrice = new Prisma.Decimal(line.unitPrice ?? product.sellingPrice.toString());
          const quantity = new Prisma.Decimal(line.quantity);
          const gross = unitPrice.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const discount = new Prisma.Decimal(line.discountAmount ?? '0');
          if (discount.greaterThan(gross)) {
            throw new BadRequestException(`Discount cannot exceed line value for SKU ${product.sku}`);
          }
          const taxable = gross.minus(discount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const totalTax = taxable.mul(product.gstRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          let cgst = new Prisma.Decimal(0);
          let sgst = new Prisma.Decimal(0);
          let igst = new Prisma.Decimal(0);
          if (input.taxMode === 'INTRA_STATE') {
            cgst = totalTax.div(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
            sgst = totalTax.minus(cgst);
          } else {
            igst = totalTax;
          }
          subtotal = subtotal.plus(gross);
          discountTotal = discountTotal.plus(discount);
          taxTotal = taxTotal.plus(totalTax);
          return {
            organizationId,
            orderId: id,
            productId: product.id,
            skuSnapshot: product.sku,
            productNameSnapshot: product.name,
            hsnCodeSnapshot: product.hsnCode,
            unitSnapshot: product.unit,
            gstRateSnapshot: product.gstRate,
            unitPrice,
            quantity,
            discountAmount: discount,
            taxableValue: taxable,
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: igst,
            lineTotal: taxable.plus(totalTax),
          };
        });
        const grandTotal = subtotal.minus(discountTotal).plus(taxTotal);

        await tx.salesOrderLine.deleteMany({ where: { organizationId, orderId: id } });
        await tx.salesOrderLine.createMany({ data: lineData });
        const updated = await tx.salesOrder.update({
          where: { id },
          data: {
            retailerId: input.retailerId,
            warehouseId: input.warehouseId,
            taxMode: input.taxMode,
            placeOfSupplyStateCode: input.placeOfSupplyStateCode ?? existing.placeOfSupplyStateCode,
            orderDate: input.orderDate ?? existing.orderDate,
            expectedDeliveryAt: input.expectedDeliveryAt ?? existing.expectedDeliveryAt,
            notes: input.notes ?? existing.notes,
            subtotal,
            discountTotal,
            taxTotal,
            grandTotal,
          },
          include: { lines: true },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'SalesOrder',
            entityId: id,
            action: 'UPDATE_DRAFT',
            oldValues: {
              retailerId: existing.retailerId,
              warehouseId: existing.warehouseId,
              lineCount: existing.lines.length,
              grandTotal: existing.grandTotal.toString(),
            },
            newValues: {
              retailerId: updated.retailerId,
              warehouseId: updated.warehouseId,
              lineCount: updated.lines.length,
              grandTotal: grandTotal.toFixed(2),
            },
          },
        });
        return updated;
      },
    );
  }

  async confirm(
    organizationId: string,
    actorId: string,
    id: string,
    key: string,
  ): Promise<unknown> {
    return this.runIdempotent(organizationId, actorId, 'sales-order.confirm', key, { id }, async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { id, organizationId },
        include: { lines: true },
      });
      if (!order) throw new NotFoundException('Sales order not found');
      if (order.status !== 'DRAFT') throw new ConflictException('Only draft orders can be confirmed');

      // Lock product rows in deterministic order so competing confirmations serialize.
      const productIds = [...new Set(order.lines.map((line) => line.productId))].sort();
      for (const productId of productIds) {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
      }

      for (const line of order.lines) {
        const movementGroups = await tx.stockMovement.groupBy({
          by: ['movementType'],
          where: {
            organizationId,
            productId: line.productId,
            warehouseId: order.warehouseId,
          },
          _sum: { quantity: true },
        });
        let onHand = new Prisma.Decimal(0);
        for (const movement of movementGroups) {
          const quantity = movement._sum.quantity ?? new Prisma.Decimal(0);
          onHand = INBOUND_MOVEMENTS.has(movement.movementType)
            ? onHand.plus(quantity)
            : onHand.minus(quantity);
        }

        const reservations = await tx.stockReservation.findMany({
          where: {
            organizationId,
            productId: line.productId,
            warehouseId: order.warehouseId,
            order: { status: { in: ['CONFIRMED', 'PARTIALLY_FULFILLED'] } },
          },
          select: { quantity: true, fulfilledQty: true, releasedQty: true },
        });
        const reserved = reservations.reduce(
          (total, reservation) => total.plus(
            reservation.quantity.minus(reservation.fulfilledQty).minus(reservation.releasedQty),
          ),
          new Prisma.Decimal(0),
        );
        const available = onHand.minus(reserved);
        if (available.lessThan(line.quantity)) {
          throw new ConflictException(
            `Insufficient available stock for SKU ${line.skuSnapshot}. Available: ${available.toFixed(3)}`,
          );
        }
      }

      for (const line of order.lines) {
        await tx.stockReservation.create({
          data: {
            organizationId,
            orderId: order.id,
            orderLineId: line.id,
            productId: line.productId,
            warehouseId: order.warehouseId,
            quantity: line.quantity,
          },
        });
      }
      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: { status: 'CONFIRMED', confirmedAt: new Date() },
        include: { lines: true, reservations: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          entityName: 'SalesOrder',
          entityId: order.id,
          action: 'CONFIRM',
          newValues: { status: 'CONFIRMED', reservationCount: updated.reservations.length },
        },
      });
      return updated;
    });
  }

  async fulfil(
    organizationId: string,
    actorId: string,
    id: string,
    key: string,
    input: { lines: Array<{ orderLineId: string; quantity: string }> },
  ): Promise<unknown> {
    return this.runIdempotent(organizationId, actorId, 'sales-order.fulfil', key, { id, input }, async (tx) => {
      // Serialize fulfilment commands for this order to prevent double dispatch.
      await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
      const order = await tx.salesOrder.findFirst({
        where: { id, organizationId },
        include: { lines: true, reservations: true },
      });
      if (!order) throw new NotFoundException('Sales order not found');
      if (!['CONFIRMED', 'PARTIALLY_FULFILLED'].includes(order.status)) {
        throw new ConflictException('Only confirmed or partially fulfilled orders can be fulfilled');
      }

      const orderLineIds = new Set(order.lines.map((line) => line.id));
      for (const requested of input.lines) {
        if (!orderLineIds.has(requested.orderLineId)) {
          throw new BadRequestException('Fulfilment contains a line that does not belong to this order');
        }
        const reservation = order.reservations.find((item) => item.orderLineId === requested.orderLineId);
        if (!reservation) throw new ConflictException('Stock reservation is missing for an order line');
        const quantity = new Prisma.Decimal(requested.quantity);
        const remaining = reservation.quantity.minus(reservation.fulfilledQty).minus(reservation.releasedQty);
        if (quantity.greaterThan(remaining)) {
          throw new ConflictException(`Fulfilment quantity exceeds reserved balance. Remaining: ${remaining.toFixed(3)}`);
        }

        await tx.stockMovement.create({
          data: {
            organizationId,
            productId: reservation.productId,
            warehouseId: reservation.warehouseId,
            movementType: 'SALE_DISPATCH',
            quantity,
            referenceType: 'SALES_ORDER',
            referenceId: order.id,
            reason: `Fulfilment of ${order.orderNumber}`,
            createdBy: actorId,
          },
        });
        await tx.stockReservation.update({
          where: { id: reservation.id },
          data: { fulfilledQty: reservation.fulfilledQty.plus(quantity) },
        });
      }

      const refreshedReservations = await tx.stockReservation.findMany({
        where: { organizationId, orderId: order.id },
      });
      const isFullyFulfilled = refreshedReservations.every((reservation) =>
        reservation.fulfilledQty.greaterThanOrEqualTo(reservation.quantity.minus(reservation.releasedQty)),
      );
      const status = isFullyFulfilled ? 'FULFILLED' : 'PARTIALLY_FULFILLED';
      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status,
          ...(isFullyFulfilled ? { fulfilledAt: new Date() } : {}),
        },
        include: { lines: true, reservations: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          entityName: 'SalesOrder',
          entityId: order.id,
          action: 'FULFIL',
          newValues: {
            status,
            dispatchedLines: input.lines.length,
            dispatchedQuantities: input.lines.map((line) => ({
              orderLineId: line.orderLineId,
              quantity: line.quantity,
            })),
          },
        },
      });
      return updated;
    });
  }

  async cancel(
    organizationId: string,
    actorId: string,
    id: string,
    key: string,
  ): Promise<unknown> {
    return this.runIdempotent(organizationId, actorId, 'sales-order.cancel', key, { id }, async (tx) => {
      const order = await tx.salesOrder.findFirst({
        where: { id, organizationId },
        include: { reservations: true },
      });
      if (!order) throw new NotFoundException('Sales order not found');
      if (order.status === 'CANCELLED') return order;
      if (order.status === 'FULFILLED') {
        throw new ConflictException('Fulfilled orders cannot be cancelled; use a return and credit note');
      }
      if (order.status === 'DRAFT') {
        const updatedDraft = await tx.salesOrder.update({
          where: { id: order.id },
          data: { status: 'CANCELLED', cancelledAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'SalesOrder',
            entityId: order.id,
            action: 'CANCEL',
            newValues: { status: 'CANCELLED' },
          },
        });
        return updatedDraft;
      }

      for (const reservation of order.reservations) {
        const remaining = reservation.quantity.minus(reservation.fulfilledQty);
        await tx.stockReservation.update({
          where: { id: reservation.id },
          data: { releasedQty: remaining },
        });
      }
      const updated = await tx.salesOrder.update({
        where: { id: order.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
        include: { reservations: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          entityName: 'SalesOrder',
          entityId: order.id,
          action: 'CANCEL',
          newValues: { status: 'CANCELLED', releasedReservations: order.reservations.length },
        },
      });
      return updated;
    });
  }

  private async runIdempotent<T>(
    organizationId: string,
    actorId: string,
    operation: string,
    key: string,
    payload: unknown,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    if (!key || key.length < 8 || key.length > 255) {
      throw new BadRequestException('Idempotency-Key header must contain 8 to 255 characters');
    }
    const requestHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const uniqueWhere = {
      organizationId_actorId_operation_key: { organizationId, actorId, operation, key },
    };
    // Serializable transactions can abort under legitimate concurrent writes (P2034).
    // Retry the whole unit of work so stock checks and reservations are recalculated
    // against the latest committed state rather than asking clients to guess whether
    // an operation partially succeeded.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existing = await tx.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing) {
            if (existing.requestHash !== requestHash) {
              throw new ConflictException('Idempotency key was already used with a different request');
            }
            if (existing.response) return existing.response as unknown as T;
            throw new ConflictException('The original request has no stored response; use a new idempotency key');
          }
          const record = await tx.idempotencyRecord.create({
            data: { organizationId, actorId, operation, key, requestHash },
          });
          const result = await work(tx);
          await tx.idempotencyRecord.update({
            where: { id: record.id },
            data: { response: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue },
          });
          return result;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
          if (attempt < 2) continue;
          throw new ConflictException('Concurrent updates prevented this operation. Retry with the same idempotency key.');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const existing = await this.prisma.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing?.requestHash === requestHash && existing.response) {
            return existing.response as unknown as T;
          }
          if (existing && existing.requestHash !== requestHash) {
            throw new ConflictException('Idempotency key was already used with a different request');
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Unable to complete the operation after concurrent updates');

  }
}
