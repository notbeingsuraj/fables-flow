import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@fables-flow/database';
import type { CreatePaymentReceiptInput } from '@fables-flow/validation';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async createReceipt(
    organizationId: string,
    actorId: string,
    key: string,
    input: CreatePaymentReceiptInput,
  ): Promise<unknown> {
    return this.runIdempotent(
      organizationId,
      actorId,
      'payment.receipt.create',
      key,
      input,
      async (tx) => {
        const invoiceIds = input.allocations.map((item) => item.invoiceId).sort();
        // Lock invoices in a deterministic order so concurrent receipts cannot
        // over-allocate the same outstanding balance or deadlock each other.
        for (const invoiceId of invoiceIds) {
          await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        }

        const invoices = await tx.invoice.findMany({
          where: {
            organizationId,
            id: { in: invoiceIds },
            retailerId: input.retailerId,
            status: 'ISSUED',
          },
        });
        if (invoices.length !== invoiceIds.length) {
          throw new NotFoundException('One or more invoices were not found for this retailer');
        }

        const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
        const allocations = input.allocations.map((allocation) => {
          const invoice = invoiceById.get(allocation.invoiceId);
          if (!invoice) throw new NotFoundException('Invoice not found');
          const amount = new Prisma.Decimal(allocation.amount);
          const outstanding = invoice.grandTotal.minus(invoice.creditNoteTotal).minus(invoice.amountPaid);
          if (outstanding.lessThanOrEqualTo(0)) {
            throw new ConflictException(`Invoice ${invoice.invoiceNumber} is already fully paid`);
          }
          if (amount.greaterThan(outstanding)) {
            throw new ConflictException(
              `Allocation exceeds outstanding balance for invoice ${invoice.invoiceNumber} (${outstanding.toFixed(2)} remaining)`,
            );
          }
          return { invoice, amount };
        });

        const allocatedTotal = allocations.reduce(
          (sum, item) => sum.plus(item.amount),
          new Prisma.Decimal(0),
        );
        const receiptAmount = new Prisma.Decimal(input.amount);
        if (allocatedTotal.greaterThan(receiptAmount)) {
          throw new BadRequestException('Allocated amount cannot exceed receipt amount');
        }

        const now = input.receivedAt ?? new Date();
        const financialYear = this.getFinancialYear(now);
        const sequence = await tx.financialSequence.upsert({
          where: {
            organizationId_documentType_financialYear: {
              organizationId,
              documentType: 'PAYMENT_RECEIPT',
              financialYear,
            },
          },
          create: {
            organizationId,
            documentType: 'PAYMENT_RECEIPT',
            financialYear,
            prefix: 'RCPT',
            nextNumber: 1,
          },
          update: { nextNumber: { increment: 1 } },
        });
        const receiptNumber = `${sequence.prefix}/${financialYear.slice(2)}/${String(sequence.nextNumber).padStart(6, '0')}`;

        const receipt = await tx.paymentReceipt.create({
          data: {
            organizationId,
            receiptNumber,
            retailerId: input.retailerId,
            amount: receiptAmount,
            method: input.method,
            reference: input.reference,
            receivedAt: now,
            notes: input.notes,
            createdBy: actorId,
            allocations: {
              createMany: {
                data: allocations.map(({ invoice, amount }) => ({
                  organizationId,
                  invoiceId: invoice.id,
                  amount,
                })),
              },
            },
          },
          include: { allocations: true, retailer: { select: { id: true, name: true } } },
        });

        for (const { invoice, amount } of allocations) {
          const amountPaid = invoice.amountPaid.plus(amount);
          const netPayable = invoice.grandTotal.minus(invoice.creditNoteTotal);
          const paymentStatus = amountPaid.greaterThanOrEqualTo(netPayable)
            ? 'PAID'
            : 'PARTIALLY_PAID';
          await tx.invoice.update({
            where: { id: invoice.id },
            data: { amountPaid, paymentStatus },
          });
        }

        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'PaymentReceipt',
            entityId: receipt.id,
            action: 'RECORD_RECEIPT',
            newValues: {
              receiptNumber,
              retailerId: input.retailerId,
              amount: receiptAmount.toFixed(2),
              allocatedAmount: allocatedTotal.toFixed(2),
              unallocatedAmount: receiptAmount.minus(allocatedTotal).toFixed(2),
              invoiceIds,
            },
          },
        });
        return receipt;
      },
    );
  }


  async reverseReceipt(
    organizationId: string,
    actorId: string,
    receiptId: string,
    key: string,
    reason: string,
  ): Promise<unknown> {
    return this.runIdempotent(
      organizationId,
      actorId,
      'payment.receipt.reverse',
      key,
      { receiptId, reason },
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM payment_receipts WHERE id = ${receiptId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        const receipt = await tx.paymentReceipt.findFirst({
          where: { id: receiptId, organizationId },
          include: { allocations: true },
        });
        if (!receipt) throw new NotFoundException('Payment receipt not found');
        if (receipt.status === 'REVERSED') {
          throw new ConflictException('Payment receipt has already been reversed');
        }

        const invoiceIds = [...new Set(receipt.allocations.map((allocation) => allocation.invoiceId))].sort();
        for (const invoiceId of invoiceIds) {
          await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        }
        const invoices = await tx.invoice.findMany({
          where: { organizationId, id: { in: invoiceIds } },
        });
        if (invoices.length !== invoiceIds.length) {
          throw new ConflictException('An allocated invoice no longer exists; receipt reversal cannot be completed safely');
        }
        const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
        const totalsByInvoice = new Map<string, Prisma.Decimal>();
        for (const allocation of receipt.allocations) {
          const previous = totalsByInvoice.get(allocation.invoiceId) ?? new Prisma.Decimal(0);
          totalsByInvoice.set(allocation.invoiceId, previous.plus(allocation.amount));
        }

        for (const [invoiceId, reversalAmount] of totalsByInvoice) {
          const invoice = invoiceById.get(invoiceId);
          if (!invoice) throw new ConflictException('Allocated invoice not found');
          if (invoice.amountPaid.lessThan(reversalAmount)) {
            throw new ConflictException('Invoice paid balance is lower than this receipt allocation; reconcile payment history before reversal');
          }
          const amountPaid = invoice.amountPaid.minus(reversalAmount);
          const netPayable = invoice.grandTotal.minus(invoice.creditNoteTotal);
          const paymentStatus = netPayable.lessThanOrEqualTo(0) || amountPaid.greaterThanOrEqualTo(netPayable)
            ? 'PAID'
            : amountPaid.greaterThan(0)
              ? 'PARTIALLY_PAID'
              : 'UNPAID';
          await tx.invoice.update({
            where: { id: invoiceId },
            data: { amountPaid, paymentStatus },
          });
        }

        const reversed = await tx.paymentReceipt.update({
          where: { id: receiptId },
          data: {
            status: 'REVERSED',
            reversedAt: new Date(),
            reversedBy: actorId,
            reversalReason: reason,
          },
          include: { allocations: true, retailer: { select: { id: true, name: true } } },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'PaymentReceipt',
            entityId: receiptId,
            action: 'REVERSE_RECEIPT',
            oldValues: { status: 'ACTIVE', receiptNumber: receipt.receiptNumber },
            newValues: {
              status: 'REVERSED',
              reason,
              reversedAllocationTotal: [...totalsByInvoice.values()]
                .reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0))
                .toFixed(2),
              affectedInvoiceIds: invoiceIds,
            },
          },
        });
        return reversed;
      },
    );
  }

  async getOutstanding(organizationId: string, retailerId?: string): Promise<unknown> {
    const invoices = await this.prisma.invoice.findMany({
      where: {
        organizationId,
        status: 'ISSUED',
        ...(retailerId ? { retailerId } : {}),
      },
      include: { retailer: { select: { id: true, name: true } } },
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
    });
    const data = invoices.flatMap((invoice) => {
      const netPayable = invoice.grandTotal.minus(invoice.creditNoteTotal);
      const outstanding = netPayable.minus(invoice.amountPaid);
      return outstanding.greaterThan(0)
        ? [{ ...invoice, netPayable: netPayable.toFixed(2), outstandingAmount: outstanding.toFixed(2) }]
        : [];
    });
    const totalOutstanding = data.reduce(
      (sum, invoice) => sum.plus(invoice.outstandingAmount),
      new Prisma.Decimal(0),
    );
    const customerCreditBalance = invoices.reduce((sum, invoice) => {
      const netPayable = invoice.grandTotal.minus(invoice.creditNoteTotal);
      const credit = invoice.amountPaid.minus(netPayable);
      return credit.greaterThan(0) ? sum.plus(credit) : sum;
    }, new Prisma.Decimal(0));
    return {
      data,
      summary: {
        invoiceCount: data.length,
        totalOutstanding: totalOutstanding.toFixed(2),
        customerCreditBalance: customerCreditBalance.toFixed(2),
        currency: 'INR',
      },
    };
  }

  async getReceipt(organizationId: string, id: string): Promise<unknown> {
    const receipt = await this.prisma.paymentReceipt.findFirst({
      where: { id, organizationId },
      include: {
        retailer: { select: { id: true, name: true, gstin: true } },
        allocations: {
          include: {
            invoice: { select: { id: true, invoiceNumber: true, grandTotal: true, amountPaid: true, paymentStatus: true } },
          },
        },
      },
    });
    if (!receipt) throw new NotFoundException('Payment receipt not found');
    return receipt;
  }

  private getFinancialYear(date: Date): string {
    const indiaDate = new Date(date.getTime() + 330 * 60 * 1000);
    const year = indiaDate.getUTCFullYear();
    const start = indiaDate.getUTCMonth() >= 3 ? year : year - 1;
    return `${start}-${String(start + 1).slice(-2)}`;
  }

  private async runIdempotent<T>(
    organizationId: string,
    actorId: string,
    operation: string,
    key: string,
    payload: unknown,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    if (!key || key.length < 8 || key.length > 255) {
      throw new BadRequestException('Idempotency-Key header must contain 8 to 255 characters');
    }
    const requestHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const uniqueWhere = {
      organizationId_actorId_operation_key: { organizationId, actorId, operation, key },
    };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existing = await tx.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing) {
            if (existing.requestHash !== requestHash) {
              throw new ConflictException('Idempotency key was already used with a different request');
            }
            if (existing.response) return existing.response as unknown as T;
            throw new ConflictException('Original request has no stored response; use a new idempotency key');
          }
          const record = await tx.idempotencyRecord.create({
            data: { organizationId, actorId, operation, key, requestHash },
          });
          const result = await work(tx);
          await tx.idempotencyRecord.update({
            where: { id: record.id },
            data: { response: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue },
          });
          return result;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
          if (attempt < 2) continue;
          throw new ConflictException('Concurrent payment update was blocked. Retry with the same idempotency key.');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const existing = await this.prisma.idempotencyRecord.findUnique({ where: uniqueWhere });
          if (existing?.requestHash === requestHash && existing.response) {
            return existing.response as unknown as T;
          }
          if (existing && existing.requestHash !== requestHash) {
            throw new ConflictException('Idempotency key was already used with a different request');
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Unable to record payment after concurrent updates');
  }
}
