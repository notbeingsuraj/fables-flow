import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@fables-flow/database';
import { PaymentsService } from './payments.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('PaymentsService', () => {
  const tx = {
    $queryRaw: vi.fn(),
    idempotencyRecord: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    invoice: { findMany: vi.fn(), update: vi.fn() },
    financialSequence: { upsert: vi.fn() },
    paymentReceipt: { create: vi.fn(), findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
    idempotencyRecord: { findUnique: vi.fn() },
    invoice: { findMany: vi.fn() },
    paymentReceipt: { findFirst: vi.fn() },
  };
  let service: PaymentsService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.idempotencyRecord.create.mockResolvedValue({ id: 'idem-1' });
    tx.idempotencyRecord.update.mockResolvedValue({ id: 'idem-1' });
    tx.invoice.findMany.mockResolvedValue([{
      id: 'invoice-1',
      invoiceNumber: 'INV/26-27/000001',
      retailerId: 'retailer-1',
      status: 'ISSUED',
      grandTotal: new Prisma.Decimal('500.00'),
      amountPaid: new Prisma.Decimal('0.00'),
      creditNoteTotal: new Prisma.Decimal('0.00'),
    }]);
    tx.financialSequence.upsert.mockResolvedValue({ prefix: 'RCPT', nextNumber: 1 });
    tx.paymentReceipt.create.mockResolvedValue({ id: 'receipt-1', receiptNumber: 'RCPT/26-27/000001' });
    service = new PaymentsService(prisma as unknown as PrismaService);
  });

  it('records a receipt, allocates it and updates invoice payment status atomically', async () => {
    await service.createReceipt('org-1', 'user-1', 'payment-key-001', {
      retailerId: 'retailer-1',
      amount: '300.00',
      method: 'UPI',
      allocations: [{ invoiceId: 'invoice-1', amount: '300.00' }],
    });

    expect(tx.paymentReceipt.create).toHaveBeenCalledOnce();
    const update = tx.invoice.update.mock.calls[0]?.[0] as { data: { amountPaid: Prisma.Decimal; paymentStatus: string } };
    expect(update.data.amountPaid.toFixed(2)).toBe('300.00');
    expect(update.data.paymentStatus).toBe('PARTIALLY_PAID');
    expect(tx.auditLog.create).toHaveBeenCalledOnce();
    expect(tx.idempotencyRecord.update).toHaveBeenCalledOnce();
  });

  it('rejects an allocation that exceeds the invoice outstanding balance', async () => {
    await expect(service.createReceipt('org-1', 'user-1', 'payment-key-002', {
      retailerId: 'retailer-1',
      amount: '600.00',
      method: 'CASH',
      allocations: [{ invoiceId: 'invoice-1', amount: '600.00' }],
    })).rejects.toThrow('Allocation exceeds outstanding balance');

    expect(tx.paymentReceipt.create).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });
});
