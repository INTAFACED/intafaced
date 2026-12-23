import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';

const schema = serviceEnvSchema
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(edgeEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-pay'),
      HTTP_PORT: z.coerce.number().int().default(4006),
      IDENTITY_URL: z.string().url().optional(),
      IDENTITY_ADMISSION_SECRET: z.string().min(32).optional(),
    }),
  );

export { schema };
export const env = loadEnv(schema);
