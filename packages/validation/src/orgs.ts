import { z } from 'zod';

export const updateOrgSettingsSchema = z.object({
  settings: z.record(z.any()), // Can be refined later based on actual settings schema
});

export type UpdateOrgSettingsInput = z.infer<typeof updateOrgSettingsSchema>;

export const updateOrganizationTaxProfileSchema = z.object({
  legalName: z.string().trim().min(2).max(255),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN'),
  gstStateCode: z.string().regex(/^\d{2}$/, 'GST state code must be two digits'),
  registeredAddress: z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0, 'Registered address is required'),
}).strict().refine((value) => value.gstin.slice(0, 2) === value.gstStateCode, {
  message: 'GSTIN state prefix must match GST state code',
  path: ['gstStateCode'],
});

export type UpdateOrganizationTaxProfileInput = z.infer<typeof updateOrganizationTaxProfileSchema>;
