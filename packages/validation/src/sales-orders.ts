import { z } from 'zod';

const decimalQuantity = z.string().regex(/^\d{1,11}(\.\d{1,3})?$/).refine((value) => Number(value) > 0, 'Quantity must be greater than zero');
const decimalMoney = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).refine((value) => Number.isFinite(Number(value)) && Number(value) >= 0, 'Amount must be zero or greater');

export const createSalesOrderSchema = z.object({
  retailerId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  taxMode: z.enum(['INTRA_STATE', 'INTER_STATE']),
  placeOfSupplyStateCode: z.string().regex(/^\d{2}$/).optional(),
  orderDate: z.coerce.date().optional(),
  expectedDeliveryAt: z.coerce.date().optional(),
  notes: z.string().trim().max(4000).optional(),
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: decimalQuantity,
    unitPrice: decimalMoney.optional(),
    discountAmount: decimalMoney.optional(),
  }).strict()).min(1).max(200),
}).strict().superRefine((value, context) => {
  const ids = value.lines.map((line) => line.productId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lines'],
      message: 'Each product may appear only once per order; combine duplicate quantities',
    });
  }
});

export const updateSalesOrderDraftSchema = createSalesOrderSchema;

export const fulfilSalesOrderSchema = z.object({
  lines: z.array(z.object({
    orderLineId: z.string().uuid(),
    quantity: decimalQuantity,
  }).strict()).min(1).max(200),
}).strict().superRefine((value, context) => {
  const ids = value.lines.map((line) => line.orderLineId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lines'],
      message: 'A sales order line may appear only once per fulfilment request',
    });
  }
});

export const salesOrderQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['DRAFT', 'CONFIRMED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'CANCELLED']).optional(),
  retailerId: z.string().uuid().optional(),
});

export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;
export type UpdateSalesOrderDraftInput = z.infer<typeof updateSalesOrderDraftSchema>;
export type FulfilSalesOrderInput = z.infer<typeof fulfilSalesOrderSchema>;
export type SalesOrderQuery = z.infer<typeof salesOrderQuerySchema>;
