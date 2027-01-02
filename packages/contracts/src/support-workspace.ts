import { z } from 'zod';

export const supportExpectedSequenceSchema = z.number().int().nonnegative();
