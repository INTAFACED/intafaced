import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv, natsEnvSchema } from '@intafaced/config';
import { signedInReader } from '@intafaced/feature-kit';
import { z } from 'zod';

/** Compose files pass a setting that isn't there as an empty string. */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const whole = (usual: number, { least, most }: { readonly least: number; readonly most: number }) =>
  blankable(z.coerce.number().int().min(least).max(most).default(usual));

const HERE = ['127.0.0.1', 'localhost', '[::1]'];

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(natsEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-follow'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4061),
      DATABASE_URL: z.string().url(),
      DATABASE_POOL_MAX: whole(4, { least: 2, most: 50 }),
      /**
       * The practice exchange on this machine, which holds the one line to the real exchange and reads past trades and prices for this service
       * (packages/venue-practice/src/trader-past.ts). NO DEFAULT follow.source_unset: blank asks nobody.
       */
      FOLLOW_SOURCE_URL: blankable(
        z
          .string()
          .url()
          .refine((url) => HERE.includes(new URL(url).hostname), 'the exchange that reads for this service stands on this machine')
          .optional(),
      ),
      /** What the app takes of each trade, in basis points. The owner's. NO DEFAULT follow.app_fee_unset */
      FOLLOW_APP_FEE_BPS: blankable(
        z
          .string()
          .regex(/^\d{1,3}(\.\d{1,4})?$/)
          .optional(),
      ),
      /** Protection of this process and not a plan: how many looks one person may ask for in an hour. */
      FOLLOW_LOOKS_PER_HOUR: whole(60, { least: 1, most: 100_000 }),
      /** A look is deleted after so many days, and with the last one of a trader all that was read about them for this person. */
      FOLLOW_KEEP_DAYS: whole(30, { least: 1, most: 3_650 }),
      /** Reads the traders that were drawn by lot (`drawn.ts`), while nobody else waits. It takes some hours of quiet reading a week. Blank: off. */
      FOLLOW_READS_DRAWN: blankable(z.enum(['on', 'off']).default('off')),
      EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
    }),
  );

export function readSettings() {
  const env = loadEnv(schema);
  return { env, signedIn: signedInReader(edgeTrustFromEnv(env), env.SERVICE_NAME) };
}
