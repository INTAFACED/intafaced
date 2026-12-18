import { z } from 'zod';

export const confirmedSchema = z.object({ confirmed: z.literal(true) });
