import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createWarehouseSchema, updateWarehouseSchema } from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { WarehousesService } from './warehouses.service';

@ApiTags('Warehouses')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('warehouses')
export class WarehousesController {
  constructor(private readonly warehousesService: WarehousesService) {}

  @Get()
  @RequirePermissions('inventory.read')
  @ApiOperation({ summary: 'List active warehouses' })
  findAll(@CurrentUser('orgId') organizationId: string): Promise<unknown> {
    return this.warehousesService.findAll(organizationId);
  }

  @Post()
  @RequirePermissions('inventory.manage')
  @ApiOperation({ summary: 'Create a warehouse' })
  create(@CurrentUser('orgId') organizationId: string, @Body() body: unknown): Promise<unknown> {
    return this.warehousesService.create(organizationId, createWarehouseSchema.parse(body));
  }

  @Patch(':id')
  @RequirePermissions('inventory.manage')
  @ApiOperation({ summary: 'Update a warehouse' })
  update(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.warehousesService.update(organizationId, id, updateWarehouseSchema.parse(body));
  }
}
