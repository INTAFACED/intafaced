import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const feesSchema = z.record(z.string(), z.object({ maker: decimalSchema, taker: decimalSchema }).passthrough());
