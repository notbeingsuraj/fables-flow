import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { RetailersService } from './retailers.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('RetailersService tenant boundaries', () => {
  const retailer = {
    id: 'retailer-1',
    organizationId: 'org-a',
    name: 'Alpha Stores',
    deletedAt: null,
  };
  const prisma = {
    retailer: {
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  let service: RetailersService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new RetailersService(prisma as unknown as PrismaService);
  });

  it('scopes list and count queries to the authenticated organization', async () => {
    prisma.retailer.findMany.mockResolvedValue([retailer]);
    prisma.retailer.count.mockResolvedValue(1);

    const result = await service.findAll('org-a', { page: 1, limit: 25 });

    expect(prisma.retailer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-a', deletedAt: null }),
      }),
    );
    expect(prisma.retailer.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ organizationId: 'org-a', deletedAt: null }),
    });
    expect(result).toEqual(expect.objectContaining({ meta: expect.objectContaining({ totalCount: 1 }) }));
  });

  it('does not return a retailer belonging to another organization', async () => {
    prisma.retailer.findFirst.mockResolvedValue(null);
    await expect(service.findOne('org-a', 'retailer-from-org-b')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.retailer.findFirst).toHaveBeenCalledWith({
      where: { id: 'retailer-from-org-b', organizationId: 'org-a', deletedAt: null },
    });
  });

  it('sets organizationId from the authenticated context, not request data', async () => {
    prisma.retailer.create.mockResolvedValue(retailer);
    await service.create('org-a', {
      name: 'Alpha Stores',
      creditLimit: '0',
      creditDays: 0,
      openingBalance: '0',
    });
    expect(prisma.retailer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organizationId: 'org-a', name: 'Alpha Stores' }),
      }),
    );
  });

  it('archives only a retailer in the authenticated organization', async () => {
    prisma.retailer.updateMany.mockResolvedValue({ count: 1 });
    await service.remove('org-a', 'retailer-1');
    expect(prisma.retailer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'retailer-1', organizationId: 'org-a', deletedAt: null },
      }),
    );
  });
});
