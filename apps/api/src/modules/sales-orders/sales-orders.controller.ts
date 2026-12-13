import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createSalesOrderSchema,
  fulfilSalesOrderSchema,
  salesOrderQuerySchema,
  updateSalesOrderDraftSchema,
} from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { SalesOrdersService } from './sales-orders.service';

@ApiTags('Sales Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('sales-orders')
export class SalesOrdersController {
  constructor(private readonly salesOrders: SalesOrdersService) {}

  @Get()
  @RequirePermissions('sales-orders.read')
  @ApiOperation({ summary: 'List sales orders for the current organization' })
  findAll(
    @CurrentUser('orgId') organizationId: string,
    @Query() query: Record<string, string>,
  ): Promise<unknown> {
    return this.salesOrders.findAll(organizationId, salesOrderQuerySchema.parse(query));
  }

  @Get(':id')
  @RequirePermissions('sales-orders.read')
  @ApiOperation({ summary: 'Get a sales order and its reservation state' })
  findOne(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
  ): Promise<unknown> {
    return this.salesOrders.findOne(organizationId, id);
  }

  @Post()
  @RequirePermissions('sales-orders.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Create an idempotent sales order draft' })
  create(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.salesOrders.createDraft(
      organizationId,
      actorId,
      key,
      createSalesOrderSchema.parse(body),
    );
  }


  @Patch(':id')
  @RequirePermissions('sales-orders.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Replace the contents of a draft sales order' })
  updateDraft(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.salesOrders.updateDraft(
      organizationId,
      actorId,
      id,
      key,
      updateSalesOrderDraftSchema.parse(body),
    );
  }

  @Post(':id/confirm')
  @RequirePermissions('sales-orders.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Atomically reserve available stock and confirm a draft order' })
  confirm(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ): Promise<unknown> {
    return this.salesOrders.confirm(organizationId, actorId, id, key);
  }

  @Post(':id/fulfil')
  @RequirePermissions('sales-orders.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Dispatch reserved stock for some or all order lines' })
  fulfil(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.salesOrders.fulfil(
      organizationId,
      actorId,
      id,
      key,
      fulfilSalesOrderSchema.parse(body),
    );
  }

  @Post(':id/cancel')
  @RequirePermissions('sales-orders.manage')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Cancel an order and release its unfulfilled reservations' })
  cancel(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ): Promise<unknown> {
    return this.salesOrders.cancel(organizationId, actorId, id, key);
  }
}
