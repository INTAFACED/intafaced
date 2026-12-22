import { z } from 'zod';
import { edgeEnvSchema, loadEnv, serviceEnvSchema } from '@intafaced/config';

const schema = serviceEnvSchema.merge(edgeEnvSchema).merge(
  z.object({
    SERVICE_NAME: z.string().default('svc-pay'),
    HTTP_PORT: z.coerce.number().int().default(4006),
    /** Owner setting: `required` says the published withdrawal limits are in force. */
    PAY_WITHDRAWAL_LIMITS: z.enum(['off', 'required']).default('off'),
  }),
);

export const env = loadEnv(schema);
