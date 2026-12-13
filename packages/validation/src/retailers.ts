import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places');
const balance = z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'Enter a valid amount with up to 2 decimal places');

export const createRetailerSchema = z.object({
  name: z.string().trim().min(2).max(200),
  contactName: optionalText(150),
  phone: optionalText(20),
  email: z.string().trim().email().max(255).optional().or(z.literal('')),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN').optional().or(z.literal('')),
  placeOfSupplyStateCode: z.string().regex(/^\d{2}$/, 'Place-of-supply state code must be two digits').optional(),
  billingAddress: z.record(z.string(), z.unknown()).optional(),
  shippingAddress: z.record(z.string(), z.unknown()).optional(),
  creditLimit: money.default('0'),
  creditDays: z.number().int().min(0).max(3650).default(0),
  openingBalance: balance.default('0'),
  notes: z.string().max(5000).optional(),
}).strict();

export const updateRetailerSchema = createRetailerSchema.partial().extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
}).strict();

export type CreateRetailerInput = z.infer<typeof createRetailerSchema>;
export type UpdateRetailerInput = z.infer<typeof updateRetailerSchema>;
