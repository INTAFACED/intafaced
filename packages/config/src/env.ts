import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { assertProductionPosture, isProductionPosture } from './production-posture.js';
import { assertBetaPosture } from './beta-posture.js';
import { assertBetaShortcuts } from './beta-shortcuts.js';
import { assertNoLocalTestFixtures } from './local-test-guard.js';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const port = z.coerce.number().int().min(1).max(65535);

export const APP_ENVS = ['dev', 'test', 'staging', 'prod'] as const;

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(APP_ENVS).default('dev'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  SERVICE_NAME: z.string().min(1).default('unknown-service'),
  LAUNCH_DROP: z.enum(['0', 'I', 'II', 'III', 'IV', 'V']).default('0'),
});

export const postgresEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.preprocess(
    (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
    z.coerce.number().int().min(1).max(200),
  ),
  DATABASE_SSL: bool.default(false),
});

export const redisEnvSchema = z.object({
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
});

export const natsEnvSchema = z.object({
  NATS_URL: z.string().trim().min(1).default('nats://localhost:4222'),
  NATS_STREAM_PREFIX: z.string().default('INTAFACED'),
});

export const otelEnvSchema = z.object({
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().default('http://localhost:4318'),
  OTEL_ENABLED: bool.default(true),
});

export const httpEnvSchema = z.object({
  HTTP_HOST: z.string().default('0.0.0.0'),
  HTTP_PORT: port.default(3000),
});

export const edgeEnvSchema = z.object({
  EDGE_PRINCIPAL_SECRET: z.string().min(32).optional(),
  EDGE_PRINCIPAL_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/, 'must be a raw 32-byte Ed25519 public key, base64url')
    .optional(),
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(1).max(300).optional(),
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: z.coerce.number().int().min(1).max(60).optional(),
});

export function edgeTrustFromEnv(env: {
  APP_ENV?: string | undefined;
  NODE_ENV?: string | undefined;
  EDGE_PRINCIPAL_PUBLIC_KEY?: string | undefined;
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS?: number | undefined;
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS?: number | undefined;
}): {
  edgePublicKey?: string;
  principalLimits?: { maxLifetimeSeconds: number; clockSkewSeconds: number };
  allowLegacyHmac?: boolean;
} {
  if (env.EDGE_PRINCIPAL_PUBLIC_KEY === undefined) return {};
  const { EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: maxLifetimeSeconds, EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: clockSkewSeconds } = env;
  return {
    edgePublicKey: env.EDGE_PRINCIPAL_PUBLIC_KEY,
    ...(maxLifetimeSeconds !== undefined && clockSkewSeconds !== undefined
      ? { principalLimits: { maxLifetimeSeconds, clockSkewSeconds } }
      : {}),
    ...(isProductionPosture(env) ? { allowLegacyHmac: false } : {}),
  };
}

export const s2sEnvSchema = z.object({
  S2S_AUTH_MODE: z.enum(['off', 'dual', 'keypair']).default('off'),
  S2S_KEYRING: z.string().min(2).optional(),
  S2S_SIGNING_KID: z.string().min(3).max(64).optional(),
  S2S_SIGNING_KEY: z.string().min(40).optional(),
});

export const internalServiceEnvSchema = z.object({
  INTERNAL_SERVICE_SECRET: z.string().min(32),

  INTERNAL_SERVICE_BODY_BIND: z.enum(['accept-both', 'require']).default('accept-both'),
});

export const authEnvSchema = z.object({
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(3600)
    .max(60 * 60 * 24 * 90)
    .default(60 * 60 * 24 * 30),
  JWT_ISSUER: z.string().default('intafaced'),
  JWT_AUDIENCE: z.string().default('intafaced.api'),
});

const SECRET_KEY_PATTERN = /(SECRET|PASSWORD|TOKEN|PRIVATE|_KEY|CREDENTIAL|DSN|DATABASE_URL)/i;

export class EnvError extends Error {
  constructor(
    message: string,
    readonly issues: readonly string[],
  ) {
    super(message);
    this.name = 'EnvError';
  }
}

/**
 * Where every service has a key of its own, nobody gets the word they used to share. Code that still reads it finds one that only this
 * process knows, for this one run: what it signs with that opens no door anywhere.
 */
function withoutSharedWord(source: Record<string, unknown>): Record<string, unknown> {
  const word = source.INTERNAL_SERVICE_SECRET;
  if (source.S2S_AUTH_MODE !== 'keypair' || (typeof word === 'string' && word.trim() !== '')) return source;
  return { ...source, INTERNAL_SERVICE_SECRET: randomBytes(32).toString('hex') };
}

export function loadEnv<T extends z.ZodTypeAny>(schema: T, given: Record<string, unknown> = process.env): z.infer<T> {
  assertProductionPosture(given);
  assertBetaPosture(given);
  assertBetaShortcuts(given);
  assertNoLocalTestFixtures(given);
  const source = withoutSharedWord(given);
  const result = schema.safeParse(source);
  const shape = 'shape' in schema && typeof schema.shape === 'object' && schema.shape !== null ? schema.shape : undefined;
  const missingEdgeAuth =
    shape !== undefined &&
    'EDGE_PRINCIPAL_SECRET' in shape &&
    'EDGE_PRINCIPAL_PUBLIC_KEY' in shape &&
    source.EDGE_PRINCIPAL_SECRET === undefined &&
    source.EDGE_PRINCIPAL_PUBLIC_KEY === undefined &&
    !('EDGE_PRINCIPAL_PRIVATE_KEY' in shape && source.EDGE_PRINCIPAL_PRIVATE_KEY !== undefined);

  if (result.success && !missingEdgeAuth) return result.data;

  const issues = result.success
    ? []
    : result.error.issues.map((i) => {
        const path = i.path.join('.') || '(root)';
        return `${path}: ${i.message}`;
      });
  if (missingEdgeAuth) {
    issues.unshift(
      'EDGE_PRINCIPAL_SECRET: set EDGE_PRINCIPAL_PUBLIC_KEY with EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS and EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS (or the legacy EDGE_PRINCIPAL_SECRET); without one the principal header is caller-controlled',
    );
  }
  throw new EnvError(`Invalid environment for ${String(source.SERVICE_NAME ?? 'process')}:\n  - ${issues.join('\n  - ')}`, issues);
}

export function redactEnv(env: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(env)) {
    out[k] = SECRET_KEY_PATTERN.test(k) ? '«redacted»' : v;
  }
  return out;
}

export function urlForLog(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') return null;
  return raw
    .split(',')
    .map((part) => {
      try {
        const u = new URL(part.trim());
        return `${u.protocol}//${u.host}`;
      } catch {
        return '(unparseable url, not shown)';
      }
    })
    .join(',');
}

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type PostgresEnv = z.infer<typeof postgresEnvSchema>;
export type NatsEnv = z.infer<typeof natsEnvSchema>;

export const serviceEnvSchema = baseEnvSchema
  .merge(postgresEnvSchema)
  .merge(redisEnvSchema)
  .merge(natsEnvSchema)
  .merge(otelEnvSchema)
  .merge(httpEnvSchema);
