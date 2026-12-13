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
    idempotencyRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    retailer: { findFirst: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    product: { findMany: vi.fn() },
    salesOrder: { create: vi.fn(), findFirst: vi.fn() },
    salesOrderLine: { createMany: vi.fn() },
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
