import { z } from 'zod';

const quantity = z.string()
  .regex(/^\d{1,11}(\.\d{1,3})?$/)
  .refine((value) => Number.isFinite(Number(value)) && Number(value) > 0, 'Quantity must be greater than zero');

export const createCreditNoteSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  lines: z.array(z.object({
    invoiceLineId: z.string().uuid(),
    quantity,
  }).strict()).min(1).max(100),
}).strict().superRefine((value, context) => {
  const ids = value.lines.map((line) => line.invoiceLineId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lines'],
      message: 'Each invoice line may appear only once per credit note',
    });
  }
});

export type CreateCreditNoteInput = z.infer<typeof createCreditNoteSchema>;
