import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@fables-flow/database';
import { InventoryService } from './inventory.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('InventoryService stock ledger', () => {
  const prisma = {
    stockMovement: {
      groupBy: vi.fn(),
    },
  };
  let service: InventoryService;

  beforeEach(() => {
    vi.clearAllMocks();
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
