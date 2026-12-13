import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

export const createRetailerSchema = z.object({
  name: z.string().trim().min(2).max(200),
  contactName: optionalText(150),
  phone: z.string().trim().max(20).optional().or(z.literal('')),
  email: z.string().trim().email().max(255).optional().or(z.literal('')),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, 'GSTIN must contain 15 alphanumeric characters').optional().or(z.literal('')),
  billingAddress: z.record(z.string(), z.unknown()).optional(),
  shippingAddress: z.record(z.string(), z.unknown()).optional(),
  creditLimit: z.number().nonnegative().max(999999999999).default(0),
  creditDays: z.number().int().min(0).max(3650).default(0),
  openingBalance: z.number().max(999999999999).default(0),
  notes: z.string().max(5000).optional(),
}).strict();

export const updateRetailerSchema = createRetailerSchema.partial().extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
}).strict();

export type CreateRetailerInput = z.infer<typeof createRetailerSchema>;
export type UpdateRetailerInput = z.infer<typeof updateRetailerSchema>;
