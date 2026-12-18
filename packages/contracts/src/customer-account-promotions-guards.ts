import { z } from 'zod';

export const uuid = z.string().guid();
export const counter = z.number().int().nonnegative().max(2147483647);
export const link = z.object({ token: uuid, referrerId: uuid, hits: counter });
