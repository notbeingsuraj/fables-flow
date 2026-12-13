import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@fables-flow/database';
import type { CreateWarehouseInput, UpdateWarehouseInput } from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class WarehousesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(organizationId: string) {
    return this.prisma.warehouse.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async create(organizationId: string, input: CreateWarehouseInput) {
    if (!organizationId) throw new BadRequestException('Organization context is required');
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (input.isDefault) {
          await tx.warehouse.updateMany({
            where: { organizationId, isDefault: true },
            data: { isDefault: false },
          });
        }
        return tx.warehouse.create({
          data: {
            organizationId,
            name: input.name,
            code: input.code.toUpperCase(),
            address: input.address as Prisma.InputJsonValue | undefined,
            isDefault: input.isDefault,
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('A warehouse with this code already exists');
      }
      throw error;
    }
  }

  async update(organizationId: string, id: string, input: UpdateWarehouseInput) {
    const existing = await this.prisma.warehouse.findFirst({ where: { id, organizationId } });
    if (!existing) throw new NotFoundException('Warehouse not found');
    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.warehouse.updateMany({
          where: { organizationId, isDefault: true, NOT: { id } },
          data: { isDefault: false },
        });
      }
      await tx.warehouse.updateMany({
        where: { id, organizationId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.code !== undefined ? { code: input.code.toUpperCase() } : {}),
          ...(input.address !== undefined
            ? { address: input.address as Prisma.InputJsonValue }
            : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      return tx.warehouse.findFirst({ where: { id, organizationId } });
    });
  }
}
