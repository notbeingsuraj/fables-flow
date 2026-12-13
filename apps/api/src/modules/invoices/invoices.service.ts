import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@fables-flow/database';
import { PrismaService } from '../../prisma/prisma.service';

type Tx = Prisma.TransactionClient;
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  async createFromSalesOrder(
    organizationId: string,
    actorId: string,
    salesOrderId: string,
    key: string,
  ): Promise<unknown> {
    return this.runIdempotent(
      organizationId,
      actorId,
      'invoice.issue-from-sales-order',
      key,
      { salesOrderId },
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${salesOrderId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        const order = await tx.salesOrder.findFirst({
          where: { id: salesOrderId, organizationId },
          include: { retailer: true, lines: true, reservations: true },
        });
        if (!order) throw new NotFoundException('Sales order not found');
        if (!['FULFILLED', 'PARTIALLY_FULFILLED', 'CANCELLED'].includes(order.status)) {
          throw new ConflictException('Invoices can only be issued for quantities already fulfilled');
        }

        const seller = await tx.organization.findUnique({
          where: { id: organizationId },
          select: { name: true, legalName: true, gstin: true, gstStateCode: true, registeredAddress: true },
        });
        if (!seller?.legalName || !seller.gstin || !seller.gstStateCode || !this.hasAddress(seller.registeredAddress)) {
          throw new BadRequestException('Complete seller legal name, GSTIN, GST state code and registered address before issuing invoices');
        }
        if (!GSTIN_PATTERN.test(seller.gstin) || seller.gstin.slice(0, 2) !== seller.gstStateCode) {
          throw new BadRequestException('Seller GSTIN is invalid or does not match the configured GST state code');
        }

        const retailer = order.retailer;
        const placeOfSupplyStateCode = order.placeOfSupplyStateCode ?? retailer.placeOfSupplyStateCode;
        const buyerAddress = retailer.shippingAddress ?? retailer.billingAddress;
        if (!placeOfSupplyStateCode || !/^\d{2}$/.test(placeOfSupplyStateCode) || !this.hasAddress(buyerAddress)) {
          throw new BadRequestException('Retailer place-of-supply state code and shipping or billing address are required');
        }
        if (retailer.gstin && (
          !GSTIN_PATTERN.test(retailer.gstin)
        )) {
          throw new BadRequestException('Buyer GSTIN is invalid');
        }

        const reservationByLine = new Map(order.reservations.map((reservation) => [reservation.orderLineId, reservation]));
        const invoiceableLines = order.lines.flatMap((line) => {
          const reservation = reservationByLine.get(line.id);
          if (!reservation) throw new ConflictException('Stock reservation is missing for an order line');
          const invoiceable = reservation.fulfilledQty.minus(reservation.invoicedQty);
          return invoiceable.greaterThan(0) ? [{ line, reservation, quantity: invoiceable }] : [];
        });
        if (!invoiceableLines.length) {
          throw new ConflictException('There are no fulfilled quantities left to invoice');
        }

        const now = new Date();
        const financialYear = this.getFinancialYear(now);
        const sequence = await tx.financialSequence.upsert({
          where: {
            organizationId_documentType_financialYear: {
              organizationId,
              documentType: 'TAX_INVOICE',
              financialYear,
            },
          },
          create: {
            organizationId,
            documentType: 'TAX_INVOICE',
            financialYear,
            prefix: 'INV',
            nextNumber: 1,
          },
          update: { nextNumber: { increment: 1 } },
        });
        const invoiceNumber = `${sequence.prefix}/${financialYear.slice(2)}/${String(sequence.nextNumber).padStart(6, '0')}`;
        if (invoiceNumber.length > 16) {
          throw new ConflictException('Configured invoice number exceeds the GST invoice number length limit');
        }

        const intraState = seller.gstStateCode === placeOfSupplyStateCode;
        let subtotal = new Prisma.Decimal(0);
        let discountTotal = new Prisma.Decimal(0);
        let taxableTotal = new Prisma.Decimal(0);
        let cgstTotal = new Prisma.Decimal(0);
        let sgstTotal = new Prisma.Decimal(0);
        let igstTotal = new Prisma.Decimal(0);
        const invoiceLines = invoiceableLines.map(({ line, reservation, quantity }) => {
          if (!line.hsnCodeSnapshot) {
            throw new BadRequestException(`HSN code is required for SKU ${line.skuSnapshot} before invoicing`);
          }
          const gross = line.unitPrice.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const remainingOrderQuantity = line.quantity.minus(reservation.invoicedQty);
          const remainingDiscount = line.discountAmount.minus(reservation.invoicedDiscount);
          const discount = quantity.equals(remainingOrderQuantity)
            ? remainingDiscount
            : remainingDiscount.mul(quantity).div(remainingOrderQuantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          if (discount.greaterThan(gross)) {
            throw new BadRequestException(`Allocated discount exceeds invoice value for SKU ${line.skuSnapshot}`);
          }
          const taxable = gross.minus(discount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const tax = taxable.mul(line.gstRateSnapshot).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          const cgst = intraState ? tax.div(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : new Prisma.Decimal(0);
          const sgst = intraState ? tax.minus(cgst) : new Prisma.Decimal(0);
          const igst = intraState ? new Prisma.Decimal(0) : tax;
          subtotal = subtotal.plus(gross);
          discountTotal = discountTotal.plus(discount);
          taxableTotal = taxableTotal.plus(taxable);
          cgstTotal = cgstTotal.plus(cgst);
          sgstTotal = sgstTotal.plus(sgst);
          igstTotal = igstTotal.plus(igst);
          return {
            organizationId,
            salesOrderLineId: line.id,
            skuSnapshot: line.skuSnapshot,
            descriptionSnapshot: line.productNameSnapshot,
            hsnCodeSnapshot: line.hsnCodeSnapshot,
            unitSnapshot: line.unitSnapshot,
            gstRateSnapshot: line.gstRateSnapshot,
            quantity,
            unitPrice: line.unitPrice,
            discountAmount: discount,
            taxableValue: taxable,
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: igst,
            lineTotal: taxable.plus(tax),
          };
        });
        const grandTotal = taxableTotal.plus(cgstTotal).plus(sgstTotal).plus(igstTotal);
        const issued = await tx.invoice.create({
          data: {
            organizationId,
            invoiceNumber,
            financialYear,
            salesOrderId: order.id,
            retailerId: retailer.id,
            invoiceDate: now,
            placeOfSupplyStateCode,
            sellerSnapshot: {
              legalName: seller.legalName,
              gstin: seller.gstin,
              stateCode: seller.gstStateCode,
              registeredAddress: seller.registeredAddress,
            } as Prisma.InputJsonValue,
            buyerSnapshot: {
              name: retailer.name,
              gstin: retailer.gstin,
              stateCode: placeOfSupplyStateCode,
              address: buyerAddress,
            } as Prisma.InputJsonValue,
            subtotal,
            discountTotal,
            taxableTotal,
            cgstTotal,
            sgstTotal,
            igstTotal,
            grandTotal,
            createdBy: actorId,
            lines: { createMany: { data: invoiceLines } },
          },
          include: { lines: true },
        });
        for (const { reservation, quantity } of invoiceableLines) {
          await tx.stockReservation.update({
            where: { id: reservation.id },
            data: {
              invoicedQty: reservation.invoicedQty.plus(quantity),
              invoicedDiscount: reservation.invoicedDiscount.plus(
                invoiceLines.find((line) => line.salesOrderLineId === reservation.orderLineId)?.discountAmount ?? new Prisma.Decimal(0),
              ),
            },
          });
        }
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'Invoice',
            entityId: issued.id,
            action: 'ISSUE',
            newValues: {
              invoiceNumber,
              salesOrderId: order.id,
              grandTotal: grandTotal.toFixed(2),
              lineCount: invoiceLines.length,
            },
          },
        });
        return issued;
      },
    );
  }


  async createCreditNote(
    organizationId: string,
    actorId: string,
    invoiceId: string,
    key: string,
    input: import('@fables-flow/validation').CreateCreditNoteInput,
  ): Promise<unknown> {
    return this.runIdempotent(
      organizationId,
      actorId,
      'invoice.credit-note.create',
      key,
      { invoiceId, input },
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({
          where: { id: invoiceId, organizationId, status: 'ISSUED' },
          include: { lines: true },
        });
        if (!invoice) throw new NotFoundException('Issued invoice not found');

        const requestedIds = input.lines.map((line) => line.invoiceLineId).sort();
        const lineById = new Map(invoice.lines.map((line) => [line.id, line]));
        const requested = input.lines.map((item) => {
          const line = lineById.get(item.invoiceLineId);
          if (!line) throw new BadRequestException('Credit note line does not belong to this invoice');
          const quantity = new Prisma.Decimal(item.quantity);
          const remainingQty = line.quantity.minus(line.creditedQty);
          if (quantity.greaterThan(remainingQty)) {
            throw new ConflictException(`Credit quantity exceeds remaining invoice quantity for SKU ${line.skuSnapshot}`);
          }
          if (remainingQty.lessThanOrEqualTo(0)) {
            throw new ConflictException(`Invoice line ${line.skuSnapshot} has already been fully credited`);
          }
          const allocate = (total: Prisma.Decimal, credited: Prisma.Decimal) => {
            const remaining = total.minus(credited);
            return quantity.equals(remainingQty)
              ? remaining
              : remaining.mul(quantity).div(remainingQty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          };
          const discount = allocate(line.discountAmount, line.creditedDiscount);
          const taxable = allocate(line.taxableValue, line.creditedTaxable);
          const cgst = allocate(line.cgstAmount, line.creditedCgst);
          const sgst = allocate(line.sgstAmount, line.creditedSgst);
          const igst = allocate(line.igstAmount, line.creditedIgst);
          const lineTotal = taxable.plus(cgst).plus(sgst).plus(igst);
          const subtotal = line.unitPrice.mul(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          return {
            line,
            quantity,
            subtotal,
            discount,
            taxable,
            cgst,
            sgst,
            igst,
            lineTotal,
          };
        });

        let subtotal = new Prisma.Decimal(0);
        let discountTotal = new Prisma.Decimal(0);
        let taxableTotal = new Prisma.Decimal(0);
        let cgstTotal = new Prisma.Decimal(0);
        let sgstTotal = new Prisma.Decimal(0);
        let igstTotal = new Prisma.Decimal(0);
        let grandTotal = new Prisma.Decimal(0);
        const creditLines = requested.map((item) => {
          subtotal = subtotal.plus(item.subtotal);
          discountTotal = discountTotal.plus(item.discount);
          taxableTotal = taxableTotal.plus(item.taxable);
          cgstTotal = cgstTotal.plus(item.cgst);
          sgstTotal = sgstTotal.plus(item.sgst);
          igstTotal = igstTotal.plus(item.igst);
          grandTotal = grandTotal.plus(item.lineTotal);
          return {
            organizationId,
            invoiceLineId: item.line.id,
            skuSnapshot: item.line.skuSnapshot,
            descriptionSnapshot: item.line.descriptionSnapshot,
            hsnCodeSnapshot: item.line.hsnCodeSnapshot,
            unitSnapshot: item.line.unitSnapshot,
            gstRateSnapshot: item.line.gstRateSnapshot,
            quantity: item.quantity,
            subtotal: item.subtotal,
            discountAmount: item.discount,
            taxableValue: item.taxable,
            cgstAmount: item.cgst,
            sgstAmount: item.sgst,
            igstAmount: item.igst,
            lineTotal: item.lineTotal,
          };
        });
        if (grandTotal.lessThanOrEqualTo(0)) {
          throw new BadRequestException('Credit note total must be greater than zero');
        }
        const remainingInvoiceValue = invoice.grandTotal.minus(invoice.creditNoteTotal);
        if (grandTotal.greaterThan(remainingInvoiceValue)) {
          throw new ConflictException('Credit note exceeds the remaining invoice value');
        }

        const now = new Date();
        const financialYear = this.getFinancialYear(now);
        const sequence = await tx.financialSequence.upsert({
          where: {
            organizationId_documentType_financialYear: {
              organizationId,
              documentType: 'CREDIT_NOTE',
              financialYear,
            },
          },
          create: {
            organizationId,
            documentType: 'CREDIT_NOTE',
            financialYear,
            prefix: 'CN',
            nextNumber: 1,
          },
          update: { nextNumber: { increment: 1 } },
        });
        const creditNoteNumber = `${sequence.prefix}/${financialYear.slice(2)}/${String(sequence.nextNumber).padStart(6, '0')}`;
        if (creditNoteNumber.length > 20) {
          throw new ConflictException('Configured credit note number exceeds the supported length');
        }

        const creditNote = await tx.creditNote.create({
          data: {
            organizationId,
            invoiceId,
            creditNoteNumber,
            financialYear,
            reason: input.reason,
            issueDate: now,
            subtotal,
            discountTotal,
            taxableTotal,
            cgstTotal,
            sgstTotal,
            igstTotal,
            grandTotal,
            createdBy: actorId,
            lines: { createMany: { data: creditLines } },
          },
          include: { lines: true },
        });

        for (const item of requested) {
          await tx.invoiceLine.update({
            where: { id: item.line.id },
            data: {
              creditedQty: item.line.creditedQty.plus(item.quantity),
              creditedDiscount: item.line.creditedDiscount.plus(item.discount),
              creditedTaxable: item.line.creditedTaxable.plus(item.taxable),
              creditedCgst: item.line.creditedCgst.plus(item.cgst),
              creditedSgst: item.line.creditedSgst.plus(item.sgst),
              creditedIgst: item.line.creditedIgst.plus(item.igst),
              creditedTotal: item.line.creditedTotal.plus(item.lineTotal),
            },
          });
        }

        const nextCreditNoteTotal = invoice.creditNoteTotal.plus(grandTotal);
        const netPayable = invoice.grandTotal.minus(nextCreditNoteTotal);
        const paymentStatus = netPayable.lessThanOrEqualTo(0) || invoice.amountPaid.greaterThanOrEqualTo(netPayable)
          ? 'PAID'
          : invoice.amountPaid.greaterThan(0)
            ? 'PARTIALLY_PAID'
            : 'UNPAID';
        await tx.invoice.update({
          where: { id: invoice.id },
          data: { creditNoteTotal: nextCreditNoteTotal, paymentStatus },
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            entityName: 'CreditNote',
            entityId: creditNote.id,
            action: 'ISSUE',
            newValues: {
              creditNoteNumber,
              invoiceId,
              invoiceNumber: invoice.invoiceNumber,
              reason: input.reason,
              grandTotal: grandTotal.toFixed(2),
              lineCount: creditLines.length,
              netInvoiceValue: netPayable.toFixed(2),
              customerCreditBalance: invoice.amountPaid.greaterThan(netPayable)
                ? invoice.amountPaid.minus(netPayable).toFixed(2)
                : '0.00',
            },
          },
        });
        return creditNote;
      },
    );
  }

  async findOne(organizationId: string, id: string): Promise<unknown> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, organizationId },
      include: { lines: true, creditNotes: { include: { lines: true }, orderBy: { issueDate: 'desc' } }, retailer: true, salesOrder: { select: { id: true, orderNumber: true } } },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  private hasAddress(value: Prisma.JsonValue | null): boolean {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
  }

  private getFinancialYear(date: Date): string {
    // India financial year boundary is midnight IST on 1 April.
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
            throw new ConflictException('The original request has no stored response; use a new idempotency key');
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
          throw new ConflictException('Concurrent invoice issuance was blocked. Retry with the same idempotency key.');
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
    throw new ConflictException('Unable to issue invoice after concurrent updates');
  }
}
