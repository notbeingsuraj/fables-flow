import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@fables-flow/database';
import { InventoryService } from './inventory.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('InventoryService stock ledger', () => {
  const tx = {
    idempotencyRecord: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    product: { findFirst: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    stockMovement: { groupBy: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    stockMovement: { groupBy: vi.fn() },
    idempotencyRecord: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
  };
  let service: InventoryService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.idempotencyRecord.create.mockResolvedValue({ id: 'idem-a' });
    tx.idempotencyRecord.update.mockResolvedValue({ id: 'idem-a' });
    tx.product.findFirst.mockResolvedValue({ id: 'product-a' });
    tx.warehouse.findFirst.mockResolvedValue({ id: 'warehouse-a' });
    tx.stockMovement.groupBy.mockResolvedValue([]);
    tx.stockMovement.create.mockResolvedValue({ id: 'movement-a', quantity: '5.000' });
    tx.auditLog.create.mockResolvedValue({ id: 'audit-a' });
    service = new InventoryService(prisma as unknown as PrismaService);
  });

  it('calculates on-hand quantity from inbound and outbound movements using decimal arithmetic', async () => {
    prisma.stockMovement.groupBy.mockResolvedValue([
      {
        productId: 'product-a',
        warehouseId: 'warehouse-a',
        movementType: 'OPENING',
        _sum: { quantity: new Prisma.Decimal('12.500') },
      },
      {
        productId: 'product-a',
        warehouseId: 'warehouse-a',
        movementType: 'SALE_DISPATCH',
        _sum: { quantity: new Prisma.Decimal('2.250') },
      },
      {
        productId: 'product-a',
        warehouseId: 'warehouse-a',
        movementType: 'SUPPLIER_RETURN',
        _sum: { quantity: new Prisma.Decimal('1.000') },
      },
    ] as never);

    const result = await service.getOnHand('org-a', {});

    expect(prisma.stockMovement.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-a' },
        by: ['productId', 'warehouseId', 'movementType'],
      }),
    );
    expect(result).toEqual([
      { productId: 'product-a', warehouseId: 'warehouse-a', quantity: '9.250' },
    ]);
  });

  it('records an inventory movement and its idempotency response atomically', async () => {
    const result = await service.createMovement('org-a', 'user-a', 'stock-movement-0001', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
      movementType: 'OPENING',
      quantity: '5.000',
    });

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.idempotencyRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: 'org-a',
        actorId: 'user-a',
        operation: 'inventory.movement.create',
        key: 'stock-movement-0001',
      }),
    });
    expect(tx.stockMovement.create).toHaveBeenCalledOnce();
    expect(tx.auditLog.create).toHaveBeenCalledOnce();
    expect(tx.idempotencyRecord.update).toHaveBeenCalledOnce();
    expect(result).toEqual({ id: 'movement-a', quantity: '5.000' });
  });

  it('replays the stored movement response without writing a second ledger entry', async () => {
    const storedResponse = { id: 'movement-existing', quantity: '5.000' };
    tx.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash: (await import('crypto')).createHash('sha256').update(JSON.stringify({
        productId: 'product-a',
        warehouseId: 'warehouse-a',
        movementType: 'OPENING',
        quantity: '5.000',
      })).digest('hex'),
      response: storedResponse,
    });

    const result = await service.createMovement('org-a', 'user-a', 'stock-movement-0002', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
      movementType: 'OPENING',
      quantity: '5.000',
    });

    expect(result).toEqual(storedResponse);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('rejects reuse of an inventory idempotency key with a different payload', async () => {
    tx.idempotencyRecord.findUnique.mockResolvedValue({
      requestHash: 'a-different-request-hash',
      response: { id: 'movement-existing' },
    });

    await expect(service.createMovement('org-a', 'user-a', 'stock-movement-0003', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
      movementType: 'OPENING',
      quantity: '7.000',
    })).rejects.toThrow('different request');

    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('retries a serialization conflict for an inventory movement', async () => {
    const serializationConflict = new Prisma.PrismaClientKnownRequestError(
      'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
      { code: 'P2034', clientVersion: 'test' },
    );
    prisma.$transaction.mockRejectedValueOnce(serializationConflict);

    await service.createMovement('org-a', 'user-a', 'stock-movement-0004', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
      movementType: 'OPENING',
      quantity: '3.000',
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.stockMovement.create).toHaveBeenCalledOnce();
  });

  it('rejects inventory movement requests without a valid idempotency key', async () => {
    await expect(service.createMovement('org-a', 'user-a', 'short', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
      movementType: 'OPENING',
      quantity: '1',
    })).rejects.toThrow('Idempotency-Key');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('applies product and warehouse filters without accepting a client tenant id', async () => {
    prisma.stockMovement.groupBy.mockResolvedValue([]);
    await service.getOnHand('org-a', {
      productId: 'product-a',
      warehouseId: 'warehouse-a',
    });

    expect(prisma.stockMovement.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-a',
          productId: 'product-a',
          warehouseId: 'warehouse-a',
        },
      }),
    );
  });
});
