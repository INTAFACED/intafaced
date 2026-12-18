import { z } from 'zod';

export const supportSurveyCapEnv = z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional());
