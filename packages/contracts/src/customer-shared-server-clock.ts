import { z } from 'zod';

export const serverTimeSchema = z.object({ serverTime: z.number() }).passthrough();
