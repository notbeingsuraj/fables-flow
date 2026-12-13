import { z } from 'zod';

const money = z.string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/)
  .refine((value) => Number.isFinite(Number(value)) && Number(value) > 0, 'Amount must be greater than zero');

export const createPaymentReceiptSchema = z.object({
  retailerId: z.string().uuid(),
  amount: money,
  method: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'OTHER']),
  reference: z.string().trim().max(120).optional(),
  receivedAt: z.coerce.date().optional(),
  notes: z.string().trim().max(2000).optional(),
  allocations: z.array(z.object({
    invoiceId: z.string().uuid(),
    amount: money,
  }).strict()).min(1).max(100),
}).strict().superRefine((value, context) => {
  const ids = value.allocations.map((allocation) => allocation.invoiceId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['allocations'],
      message: 'Each invoice may appear only once per receipt',
    });
  }
  const total = value.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0);
  if (total - Number(value.amount) > 0.000001) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['allocations'],
      message: 'Allocated amount cannot exceed the receipt amount',
    });
  }
});

export type CreatePaymentReceiptInput = z.infer<typeof createPaymentReceiptSchema>;

export const reversePaymentReceiptSchema = z.object({
  reason: z.string().trim().min(5).max(500),
}).strict();

export type ReversePaymentReceiptInput = z.infer<typeof reversePaymentReceiptSchema>;
