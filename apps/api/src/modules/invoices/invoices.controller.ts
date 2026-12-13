import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { createCreditNoteSchema } from '@fables-flow/validation';
import { InvoicesService } from './invoices.service';

@ApiTags('Invoices')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post('from-sales-order/:salesOrderId')
  @RequirePermissions('invoices.issue')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Issue an immutable tax invoice for fulfilled, uninvoiced quantities' })
  createFromSalesOrder(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('salesOrderId') salesOrderId: string,
    @Headers('idempotency-key') key: string,
  ): Promise<unknown> {
    return this.invoices.createFromSalesOrder(organizationId, actorId, salesOrderId, key);
  }

  @Post(':id/credit-notes')
  @RequirePermissions('invoices.credit')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Issue a partial or full credit note against an invoice' })
  createCreditNote(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') invoiceId: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.invoices.createCreditNote(
      organizationId,
      actorId,
      invoiceId,
      key,
      createCreditNoteSchema.parse(body),
    );
  }

  @Get(':id')
  @RequirePermissions('invoices.read')
  @ApiOperation({ summary: 'Get an issued invoice and its immutable snapshots' })
  findOne(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
  ): Promise<unknown> {
    return this.invoices.findOne(organizationId, id);
  }
}
