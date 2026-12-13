import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@fables-flow/database';
import type { CreateProductInput, PaginationQuery, UpdateProductInput } from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(organizationId: string, query: PaginationQuery) {
    const { page, limit, q } = query;
    const where: Prisma.ProductWhereInput = {
      organizationId,
      deletedAt: null,
      ...(q
        ? {
            OR: [
              { sku: { contains: q, mode: 'insensitive' } },
              { name: { contains: q, mode: 'insensitive' } },
              { hsnCode: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, totalCount] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.product.count({ where }),
    ]);
    return { data, meta: { totalCount, page, limit, totalPages: Math.ceil(totalCount / limit) } };
  }

  async findOne(organizationId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  async create(organizationId: string, input: CreateProductInput) {
    if (!organizationId) throw new BadRequestException('Organization context is required');
    try {
      return await this.prisma.product.create({
        data: {
          organizationId,
          sku: input.sku,
          name: input.name,
          description: input.description,
          hsnCode: input.hsnCode || null,
          unit: input.unit,
          gstRate: input.gstRate,
          sellingPrice: input.sellingPrice,
          purchaseCost: input.purchaseCost,
          reorderLevel: input.reorderLevel,
          isActive: input.isActive,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('A product with this SKU already exists in this organization');
      }
      throw error;
    }
  }

  async update(organizationId: string, id: string, input: UpdateProductInput) {
    await this.findOne(organizationId, id);
    const result = await this.prisma.product.updateMany({
      where: { id, organizationId, deletedAt: null },
      data: {
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.hsnCode !== undefined ? { hsnCode: input.hsnCode || null } : {}),
        ...(input.unit !== undefined ? { unit: input.unit } : {}),
        ...(input.gstRate !== undefined ? { gstRate: input.gstRate } : {}),
        ...(input.sellingPrice !== undefined ? { sellingPrice: input.sellingPrice } : {}),
        ...(input.purchaseCost !== undefined ? { purchaseCost: input.purchaseCost } : {}),
        ...(input.reorderLevel !== undefined ? { reorderLevel: input.reorderLevel } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    if (result.count !== 1) throw new NotFoundException('Product not found');
    return this.findOne(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    const result = await this.prisma.product.updateMany({
      where: { id, organizationId, deletedAt: null },
      data: { deletedAt: new Date(), isActive: false },
    });
    if (result.count !== 1) throw new NotFoundException('Product not found');
    return { success: true };
  }
}
