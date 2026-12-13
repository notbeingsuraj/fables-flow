import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createPaymentReceiptSchema, reversePaymentReceiptSchema } from '@fables-flow/validation';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('receipts')
  @RequirePermissions('payments.record')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Record a retailer payment and allocate it across outstanding invoices' })
  createReceipt(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.payments.createReceipt(
      organizationId,
      actorId,
      key,
      createPaymentReceiptSchema.parse(body),
    );
  }

  @Post('receipts/:id/reverse')
  @RequirePermissions('payments.reverse')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Reverse a receipt and unwind its invoice allocations' })
  reverseReceipt(
    @CurrentUser('orgId') organizationId: string,
    @CurrentUser('sub') actorId: string,
    @Param('id') receiptId: string,
    @Headers('idempotency-key') key: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    const parsed = reversePaymentReceiptSchema.parse(body);
    return this.payments.reverseReceipt(organizationId, actorId, receiptId, key, parsed.reason);
  }

  @Get('outstanding')
  @RequirePermissions('payments.read')
  @ApiOperation({ summary: 'List unpaid and partially paid invoices with outstanding balances' })
  getOutstanding(
    @CurrentUser('orgId') organizationId: string,
    @Query('retailerId') retailerId?: string,
  ): Promise<unknown> {
    return this.payments.getOutstanding(organizationId, retailerId);
  }

  @Get('receipts/:id')
  @RequirePermissions('payments.read')
  @ApiOperation({ summary: 'Get a payment receipt and its invoice allocations' })
  getReceipt(
    @CurrentUser('orgId') organizationId: string,
    @Param('id') id: string,
  ): Promise<unknown> {
    return this.payments.getReceipt(organizationId, id);
  }
}
