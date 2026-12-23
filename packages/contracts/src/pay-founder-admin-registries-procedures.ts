import { z } from 'zod';

export const versionSchema = z.number().int().min(1).max(2_147_483_647);

export const approvalFields = {
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
};
