import { z } from 'zod';

export const bankTransferIdSchema = z
  .string()
  .trim()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9._:-]+$/);
