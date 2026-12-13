import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@fables-flow/database';
import type { CreateRetailerInput, PaginationQuery, UpdateRetailerInput } from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class RetailersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, query: PaginationQuery): Promise<unknown> {
    const { page, limit, q } = query;
    const where: Prisma.RetailerWhereInput = {
      organizationId,
      deletedAt: null,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q } },
              { gstin: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, totalCount] = await Promise.all([
      this.prisma.retailer.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.retailer.count({ where }),
    ]);
    return { data, meta: { totalCount, page, limit, totalPages: Math.ceil(totalCount / limit) } };
  }

  async findOne(organizationId: string, id: string): Promise<unknown> {
    const retailer = await this.prisma.retailer.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
    if (!retailer) throw new NotFoundException('Retailer not found');
    return retailer;
  }

  async create(organizationId: string, input: CreateRetailerInput): Promise<unknown> {
    if (!organizationId) throw new BadRequestException('Organization context is required');
    try {
      return await this.prisma.retailer.create({
        data: {
          organizationId,
          name: input.name,
          contactName: input.contactName || null,
          phone: input.phone || null,
          email: input.email || null,
          gstin: input.gstin || null,
          placeOfSupplyStateCode: input.placeOfSupplyStateCode || null,
          billingAddress: input.billingAddress as Prisma.InputJsonValue | undefined,
          shippingAddress: input.shippingAddress as Prisma.InputJsonValue | undefined,
          creditLimit: input.creditLimit,
          creditDays: input.creditDays,
          openingBalance: input.openingBalance,
          notes: input.notes,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException('Invalid organization reference');
      }
      throw error;
    }
  }

  async update(organizationId: string, id: string, input: UpdateRetailerInput): Promise<unknown> {
    await this.findOne(organizationId, id);
    const data: Prisma.RetailerUpdateManyMutationInput = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.contactName !== undefined ? { contactName: input.contactName || null } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.email !== undefined ? { email: input.email || null } : {}),
      ...(input.gstin !== undefined ? { gstin: input.gstin || null } : {}),
      ...(input.placeOfSupplyStateCode !== undefined ? { placeOfSupplyStateCode: input.placeOfSupplyStateCode || null } : {}),
      ...(input.billingAddress !== undefined
        ? { billingAddress: input.billingAddress as Prisma.InputJsonValue }
        : {}),
      ...(input.shippingAddress !== undefined
        ? { shippingAddress: input.shippingAddress as Prisma.InputJsonValue }
        : {}),
      ...(input.creditLimit !== undefined ? { creditLimit: input.creditLimit } : {}),
      ...(input.creditDays !== undefined ? { creditDays: input.creditDays } : {}),
      ...(input.openingBalance !== undefined ? { openingBalance: input.openingBalance } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    };
    const result = await this.prisma.retailer.updateMany({
      where: { id, organizationId, deletedAt: null },
      data,
    });
    if (result.count !== 1) throw new NotFoundException('Retailer not found');
    return this.findOne(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    const result = await this.prisma.retailer.updateMany({
      where: { id, organizationId, deletedAt: null },
      data: { deletedAt: new Date(), status: 'INACTIVE' },
    });
    if (result.count !== 1) throw new NotFoundException('Retailer not found');
    return { success: true };
  }
}
