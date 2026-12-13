import { Body, Controller, Get, Headers, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createStockMovementSchema, inventoryQuerySchema } from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { InventoryService } from './inventory.service';

@ApiTags('Inventory')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get('on-hand')
  @RequirePermissions('inventory.read')
  @ApiOperation({ summary: 'Get stock on hand calculated from the immutable stock ledger' })
  getOnHand(
    @CurrentUser('orgId') organizationId: string,
    @Query() query: Record<string, string>,
  ) {
    return this.inventoryService.getOnHand(organizationId, inventoryQuerySchema.parse(query));
  }

  @Get('movements')
  @RequirePermissions('inventory.read')
  @ApiOperation({ summary: 'List the latest stock ledger movements' })
  listMovements(
    @CurrentUser('orgId') organizationId: string,
    @Query() query: Record<string, string>,
  ): Promise<unknown> {
    return this.inventoryService.listMovements(organizationId, inventoryQuerySchema.parse(query));
  }

  @Post('movements')
  @RequirePermissions('inventory.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Idempotently record a stock receipt, return or adjustment' })
  createMovement(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.inventoryService.createMovement(
      organizationId,
      actorId,
      key,
      createStockMovementSchema.parse(body),
    );
  }
}
