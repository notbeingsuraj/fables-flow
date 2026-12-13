import { beforeEach, describe, expect, it, vi } from 'vitest';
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
