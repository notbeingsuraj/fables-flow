import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@fables-flow/database';
import { InvoicesService } from './invoices.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('InvoicesService', () => {
  const tx = {
    $queryRaw: vi.fn(),
    idempotencyRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    salesOrder: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    financialSequence: { upsert: vi.fn() },
    invoice: { create: vi.fn(), findFirst: vi.fn() },
    stockReservation: { update: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
    idempotencyRecord: { findUnique: vi.fn() },
    invoice: { findFirst: vi.fn() },
  };

  let service: InvoicesService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.idempotencyRecord.create.mockResolvedValue({ id: 'idem-1' });
    tx.idempotencyRecord.update.mockResolvedValue({ id: 'idem-1' });
    tx.salesOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      status: 'CONFIRMED',
      retailer: { placeOfSupplyStateCode: '06', shippingAddress: { line1: 'Main Road' } },
      lines: [],
      reservations: [],
    });
    tx.organization.findUnique.mockResolvedValue(null);
    service = new InvoicesService(prisma as unknown as PrismaService);
  });

  it('rejects invoice issuance before any dispatch has been fulfilled', async () => {
    await expect(
      service.createFromSalesOrder('org-1', 'user-1', 'order-1', 'invoice-key-0001'),
    ).rejects.toThrow('Invoices can only be issued for quantities already fulfilled');

    expect(tx.organization.findUnique).not.toHaveBeenCalled();
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });


  it('issues an immutable intra-state invoice for fulfilled quantities with GST snapshots', async () => {
    tx.salesOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      orderNumber: 'SO-001',
      status: 'FULFILLED',
      placeOfSupplyStateCode: '06',
      retailer: {
        id: 'retailer-1',
        name: 'Retailer One',
        gstin: null,
        placeOfSupplyStateCode: '06',
        shippingAddress: { line1: 'Main Road', city: 'Ludhiana', stateCode: '06' },
        billingAddress: null,
      },
      lines: [{
        id: 'line-1',
        skuSnapshot: 'SKU-1',
        productNameSnapshot: 'Sample Item',
        hsnCodeSnapshot: '1001',
        unitSnapshot: 'PCS',
        gstRateSnapshot: new Prisma.Decimal('18'),
        unitPrice: new Prisma.Decimal('100'),
        quantity: new Prisma.Decimal('2'),
        discountAmount: new Prisma.Decimal('10'),
      }],
      reservations: [{
        id: 'reservation-1',
        orderLineId: 'line-1',
        quantity: new Prisma.Decimal('2'),
        fulfilledQty: new Prisma.Decimal('2'),
        invoicedQty: new Prisma.Decimal('0'),
        invoicedDiscount: new Prisma.Decimal('0'),
      }],
    });
    tx.organization.findUnique.mockResolvedValue({
      name: 'Seller',
      legalName: 'Seller Private Limited',
      gstin: '06ABCDE1234F1Z5',
      gstStateCode: '06',
      registeredAddress: { line1: 'Seller Road', stateCode: '06' },
    });
    tx.financialSequence.upsert.mockResolvedValue({ prefix: 'INV', nextNumber: 1 });
    tx.invoice.create.mockImplementation(async ({ data }: { data: { invoiceNumber: string; lines: { createMany: { data: Array<Record<string, unknown>> } } } }) => ({
      id: 'invoice-1',
      invoiceNumber: data.invoiceNumber,
      lines: data.lines.createMany.data,
    }));

    const result = await service.createFromSalesOrder(
      'org-1',
      'user-1',
      'order-1',
      'invoice-key-0003',
    ) as { invoiceNumber: string };

    const invoiceCall = tx.invoice.create.mock.calls[0]?.[0] as {
      data: {
        invoiceNumber: string;
        sellerSnapshot: Record<string, unknown>;
        buyerSnapshot: Record<string, unknown>;
        cgstTotal: Prisma.Decimal;
        sgstTotal: Prisma.Decimal;
        igstTotal: Prisma.Decimal;
        grandTotal: Prisma.Decimal;
        lines: { createMany: { data: Array<Record<string, unknown>> } };
      };
    };
    const issuedLine = invoiceCall.data.lines.createMany.data[0];
    if (!issuedLine) throw new Error('Expected invoice line snapshot');
    expect(result.invoiceNumber).toMatch(/^INV\/\d{2}-\d{2}\/\d{6}$/);
    expect(invoiceCall.data.sellerSnapshot.legalName).toBe('Seller Private Limited');
    expect(invoiceCall.data.buyerSnapshot.name).toBe('Retailer One');
    expect(invoiceCall.data.cgstTotal.toFixed(2)).toBe('17.10');
    expect(invoiceCall.data.sgstTotal.toFixed(2)).toBe('17.10');
    expect(invoiceCall.data.igstTotal.toFixed(2)).toBe('0.00');
    expect(invoiceCall.data.grandTotal.toFixed(2)).toBe('224.20');
    expect((issuedLine.taxableValue as Prisma.Decimal).toFixed(2)).toBe('190.00');
    expect(tx.stockReservation.update).toHaveBeenCalledOnce();
    expect(tx.auditLog.create).toHaveBeenCalledOnce();
  });

  it('requires a complete seller GST profile before issuing an invoice', async () => {
    tx.salesOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      status: 'FULFILLED',
      retailer: { placeOfSupplyStateCode: '06', shippingAddress: { line1: 'Main Road' } },
      lines: [],
      reservations: [],
    });

    await expect(
      service.createFromSalesOrder('org-1', 'user-1', 'order-1', 'invoice-key-0002'),
    ).rejects.toThrow('Complete seller legal name, GSTIN, GST state code and registered address');

    expect(tx.financialSequence.upsert).not.toHaveBeenCalled();
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });
});
