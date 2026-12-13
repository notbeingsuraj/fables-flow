import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@fables-flow/database';
import { SalesOrdersService } from './sales-orders.service';
import type { PrismaService } from '../../prisma/prisma.service';

type OrderCreateData = {
  organizationId: string;
  grandTotal: Prisma.Decimal;
  [key: string]: unknown;
};

describe('SalesOrdersService', () => {
  const product = {
    id: 'product-a',
    organizationId: 'org-a',
    sku: 'SKU-001',
    name: 'Sample Product',
    hsnCode: '1001',
    unit: 'PCS',
    gstRate: new Prisma.Decimal('18'),
    sellingPrice: new Prisma.Decimal('100'),
    deletedAt: null,
    isActive: true,
  };

  const tx = {
    $queryRaw: vi.fn(),
    idempotencyRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    retailer: { findFirst: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    product: { findMany: vi.fn() },
    salesOrder: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    salesOrderLine: { createMany: vi.fn(), deleteMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };

  const prisma = {
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
  };

  let service: SalesOrdersService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.idempotencyRecord.create.mockResolvedValue({ id: 'idem-a' });
    tx.idempotencyRecord.update.mockResolvedValue({ id: 'idem-a' });
    tx.retailer.findFirst.mockResolvedValue({ id: 'retailer-a' });
    tx.warehouse.findFirst.mockResolvedValue({ id: 'warehouse-a' });
    tx.product.findMany.mockResolvedValue([product]);
    tx.salesOrder.create.mockResolvedValue({ id: 'order-a', organizationId: 'org-a' });
    tx.salesOrderLine.createMany.mockResolvedValue({ count: 1 });
    tx.salesOrderLine.deleteMany.mockResolvedValue({ count: 0 });
    tx.salesOrder.update.mockResolvedValue({ id: 'order-a' });
    tx.salesOrder.findFirst.mockImplementation(({ where }: { where: { id: string } }) => ({
      id: where.id,
      organizationId: 'org-a',
      lines: [],
    }));
    tx.auditLog.create.mockResolvedValue({ id: 'audit-a' });
    service = new SalesOrdersService(prisma as unknown as PrismaService);
  });

  it('creates a tenant-scoped draft with decimal-safe intra-state GST snapshots', async () => {
    const result = await service.createDraft('org-a', 'user-a', 'create-order-0001', {
      retailerId: 'retailer-a',
      warehouseId: 'warehouse-a',
      taxMode: 'INTRA_STATE',
      lines: [{
        productId: 'product-a',
        quantity: '2',
        unitPrice: '100.00',
        discountAmount: '10.00',
      }],
    }) as { organizationId: string };

    const createCall = tx.salesOrder.create.mock.calls[0]?.[0] as { data: OrderCreateData };
    const lineCall = tx.salesOrderLine.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    const line = lineCall.data[0];
    if (!line) throw new Error('Expected a persisted sales order line');
    expect(createCall.data.organizationId).toBe('org-a');
    expect(line.organizationId).toBe('org-a');
    expect(line.skuSnapshot).toBe('SKU-001');
    expect((line.taxableValue as Prisma.Decimal).toFixed(2)).toBe('190.00');
    expect((line.cgstAmount as Prisma.Decimal).toFixed(2)).toBe('17.10');
    expect((line.sgstAmount as Prisma.Decimal).toFixed(2)).toBe('17.10');
    expect((line.igstAmount as Prisma.Decimal).toFixed(2)).toBe('0.00');
    expect(createCall.data.grandTotal.toFixed(2)).toBe('224.20');
    expect(result.organizationId).toBe('org-a');
    expect(tx.idempotencyRecord.create).toHaveBeenCalledOnce();
    expect(tx.idempotencyRecord.update).toHaveBeenCalledOnce();
  });


  it('replaces draft lines and recalculates totals using current tenant product data', async () => {
    tx.salesOrder.findFirst
      .mockResolvedValueOnce({
        id: 'order-a',
        organizationId: 'org-a',
        status: 'DRAFT',
        retailerId: 'retailer-old',
        warehouseId: 'warehouse-old',
        orderDate: new Date('2026-01-01T00:00:00.000Z'),
        expectedDeliveryAt: null,
        notes: 'old notes',
        grandTotal: new Prisma.Decimal('100'),
        lines: [{ id: 'old-line' }],
      })
      .mockResolvedValueOnce({
        id: 'order-a',
        organizationId: 'org-a',
        retailerId: 'retailer-a',
        warehouseId: 'warehouse-a',
        grandTotal: new Prisma.Decimal('118'),
        lines: [{ id: 'new-line', skuSnapshot: 'SKU-001' }],
      });
    tx.salesOrderLine.deleteMany.mockResolvedValue({ count: 1 });
    tx.salesOrder.update.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: 'order-a',
      organizationId: 'org-a',
      retailerId: data.retailerId,
      warehouseId: data.warehouseId,
      grandTotal: data.grandTotal,
      lines: [{ id: 'new-line', skuSnapshot: 'SKU-001' }],
    }));

    const result = await service.updateDraft('org-a', 'user-a', 'order-a', 'update-order-0001', {
      retailerId: 'retailer-a',
      warehouseId: 'warehouse-a',
      taxMode: 'INTRA_STATE',
      lines: [{ productId: 'product-a', quantity: '1' }],
    }) as { lines: Array<{ skuSnapshot: string }> };

    expect(result.lines[0]?.skuSnapshot).toBe('SKU-001');
    expect(tx.salesOrderLine.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-a', orderId: 'order-a' },
    });
    expect(tx.salesOrderLine.createMany).toHaveBeenCalledOnce();
    expect(tx.salesOrder.update).toHaveBeenCalledOnce();
    expect(tx.auditLog.create).toHaveBeenCalled();
  });

  it('refuses to edit an order after it has been confirmed', async () => {
    tx.salesOrder.findFirst.mockResolvedValueOnce({
      id: 'order-a',
      organizationId: 'org-a',
      status: 'CONFIRMED',
      lines: [],
    });
    await expect(service.updateDraft('org-a', 'user-a', 'order-a', 'update-order-0002', {
      retailerId: 'retailer-a',
      warehouseId: 'warehouse-a',
      taxMode: 'INTRA_STATE',
      lines: [{ productId: 'product-a', quantity: '1' }],
    })).rejects.toThrow('Only draft sales orders can be edited');
    expect(tx.salesOrderLine.createMany).not.toHaveBeenCalled();
  });

  it('retries a serializable transaction conflict without changing the idempotency key', async () => {
    const serializationConflict = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
      { code: 'P2034', clientVersion: 'test' },
    );
    prisma.$transaction.mockRejectedValueOnce(serializationConflict);

    await service.createDraft('org-a', 'user-a', 'create-order-retry-0001', {
      retailerId: 'retailer-a',
      warehouseId: 'warehouse-a',
      taxMode: 'INTER_STATE',
      lines: [{ productId: 'product-a', quantity: '1' }],
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.salesOrder.create).toHaveBeenCalledOnce();
  });

  it('rejects a retailer outside the authenticated organization', async () => {
    tx.retailer.findFirst.mockResolvedValue(null);
    await expect(service.createDraft('org-a', 'user-a', 'create-order-0002', {
      retailerId: 'retailer-from-org-b',
      warehouseId: 'warehouse-a',
      taxMode: 'INTER_STATE',
      lines: [{ productId: 'product-a', quantity: '1' }],
    })).rejects.toThrow('Retailer not found or inactive');
    expect(tx.salesOrder.create).not.toHaveBeenCalled();
  });
});
