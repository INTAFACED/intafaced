import { z } from 'zod';

export const SUPPORT_MERGE_REASON_MAX = 400;

const reasonSchema = z.string().trim().min(1).max(SUPPORT_MERGE_REASON_MAX);
