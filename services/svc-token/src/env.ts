import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-token'),
      HTTP_PORT: z.coerce.number().int().default(4003),

      TOKEN_ASSET_ID: z.string().default('IFC'),

      LEDGER_URL: z.string().url().default('http://localhost:4001'),

      IDENTITY_URL: z.string().url().optional(),
    }),
  );

export const env = loadEnv(schema);
export type Env = typeof env;
