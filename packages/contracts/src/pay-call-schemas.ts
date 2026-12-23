import { z } from 'zod';

export const assetIdSchema = z.string().min(1).max(16);

export const amountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');

export const limit = z.number().int().min(1).max(200);

export const id = z.string().guid();
