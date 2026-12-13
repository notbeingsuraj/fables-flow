import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('ProductsService tenant boundaries', () => {
  const product = {
    id: 'product-1',
    organizationId: 'org-a',
    sku: 'SKU-001',
    name: 'Sample Product',
    deletedAt: null,
  };
  const prisma = {
    product: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  let service: ProductsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ProductsService(prisma as unknown as PrismaService);
  });

  it('scopes list and count queries to the authenticated organization', async () => {
    prisma.product.findMany.mockResolvedValue([product]);
    prisma.product.count.mockResolvedValue(1);
    const result = await service.findAll('org-a', { page: 1, limit: 25 });

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-a', deletedAt: null }),
      }),
    );
    expect(prisma.product.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ organizationId: 'org-a', deletedAt: null }),
    });
    expect(result.meta.totalCount).toBe(1);
  });

  it('does not return a product belonging to another organization', async () => {
    prisma.product.findFirst.mockResolvedValue(null);
    await expect(service.findOne('org-a', 'product-from-org-b')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sets organizationId from the authenticated context', async () => {
    prisma.product.create.mockResolvedValue(product);
    await service.create('org-a', {
      sku: 'SKU-001',
      name: 'Sample Product',
      unit: 'PCS',
      gstRate: '18',
      sellingPrice: '125.50',
      purchaseCost: '90.00',
      reorderLevel: '5',
      isActive: true,
    });
    expect(prisma.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organizationId: 'org-a', sku: 'SKU-001' }),
      }),
    );
  });
});
