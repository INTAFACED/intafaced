import { z } from 'zod';
import { amount } from './pay-merchant-ops-procedures.js';

export const id = z.string().guid();
export const positiveAmount = amount.refine((v) => /[1-9]/.test(v), 'Enter an amount greater than zero');
