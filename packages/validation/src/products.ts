import { z } from 'zod';

const decimal = (scale: number, maxDigits = 12) =>
  z.string().regex(new RegExp(`^\\d{1,${maxDigits}}(\\.\\d{1,${scale}})?$`), 'Invalid decimal value');

export const createProductSchema = z.object({
  sku: z.string().trim().min(1).max(80),
  name: z.string().trim().min(2).max(200),
  description: z.string().max(5000).optional(),
  hsnCode: z.string().trim().max(20).optional().or(z.literal('')),
  unit: z.string().trim().min(1).max(20).default('PCS'),
  gstRate: decimal(2, 3).refine((value) => Number(value) <= 100, 'GST rate cannot exceed 100').default('0'),
  sellingPrice: decimal(2).default('0'),
  purchaseCost: decimal(2).default('0'),
  reorderLevel: decimal(3).default('0'),
  isActive: z.boolean().default(true),
}).strict();

export const updateProductSchema = createProductSchema.partial().strict();
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
