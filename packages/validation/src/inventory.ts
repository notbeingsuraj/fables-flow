import { z } from 'zod';

export const createWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(150),
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
  address: z.record(z.string(), z.unknown()).optional(),
  isDefault: z.boolean().default(false),
}).strict();

export const updateWarehouseSchema = createWarehouseSchema.partial().extend({
  isActive: z.boolean().optional(),
}).strict();

export const createStockMovementSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  movementType: z.enum([
    'OPENING',
    'PURCHASE_RECEIPT',
    'CUSTOMER_RETURN',
    'SUPPLIER_RETURN',
    'ADJUSTMENT_IN',
    'ADJUSTMENT_OUT',
  ]),
  quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).refine((value) => Number(value) > 0),
  unitCost: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).optional(),
  reason: z.string().trim().min(3).max(1000).optional(),
  referenceType: z.string().trim().max(50).optional(),
  referenceId: z.string().uuid().optional(),
}).strict().superRefine((value, context) => {
  if (value.movementType.startsWith('ADJUSTMENT') && !value.reason) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'A reason is required for stock adjustments' });
  }
});

export const inventoryQuerySchema = z.object({
  productId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
});

export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;
export type CreateStockMovementInput = z.infer<typeof createStockMovementSchema>;
export type InventoryQuery = z.infer<typeof inventoryQuerySchema>;
