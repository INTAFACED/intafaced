import { z } from 'zod';

export const marketHouseCommissionBpsSchema = z.preprocess((v) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' && v.trim() === '') return undefined;
  return v;
}, z.coerce.number().int().min(0).max(9_999).optional());
