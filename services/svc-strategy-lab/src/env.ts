import { z } from 'zod';
import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv } from '@intafaced/config';
import { signedInReader } from '@intafaced/feature-kit';
import { parseAmount, type Amount } from '@intafaced/money-math';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const whole = (fallback: number, min: number, max: number) => blankable(z.coerce.number().int().min(min).max(max).default(fallback));

const schema = baseEnvSchema.merge(httpEnvSchema).merge(
  z.object({
    SERVICE_NAME: z.string().default('svc-strategy-lab'),
    HTTP_HOST: z.string().default('127.0.0.1'),
    HTTP_PORT: z.coerce.number().int().default(4037),
    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: whole(10, 3, 50),

    /** INTAFACED's own settings, the same for all of their services: how to check what `svc-edge` says about who is signed in. */
    EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
    EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),

    /**
     * INTAFACED's app fee in basis points of the traded value, and what to call it. The owner sets it.
     * NO DEFAULT lab.app_fee_unset
     */
    LAB_APP_FEE_BPS: blankable(
      z
        .string()
        .regex(/^\d{1,3}(\.\d{1,4})?$/)
        .optional(),
    ),
    LAB_APP_FEE_LABEL: blankable(z.string().max(40).optional()),

    /**
     * Where past candles and funding rates come from: the practice exchange on this machine, which reads the real market for everybody here.
     * NO DEFAULT lab.history_unset: blank asks nobody.
     */
    LAB_HISTORY_URL: blankable(z.string().url().optional()),

    /** Coins whose past is read before anybody asks (src/market/ahead.ts), as "BTC,ETH". Blank: none. */
    LAB_READY_COINS: blankable(
      z
        .string()
        .regex(/^[A-Za-z0-9]{1,20}(,[A-Za-z0-9]{1,20}){0,19}$/)
        .optional(),
    ),

    /** Protection of this process, not a plan: what one account can make it do. */
    LAB_TESTS_PER_HOUR: whole(120, 1, 100_000),
    LAB_IDEAS_PER_HOUR: whole(20, 1, 100_000),
    LAB_DRAFTS_PER_HOUR: whole(300, 1, 100_000),

    /** Test only: freeze at a named point (src/stop-point.ts), after writing its name to LAB_STOP_FILE. */
    LAB_STOP_AT: blankable(z.string().optional()),
    LAB_STOP_FILE: blankable(z.string().optional()),
  }),
);

export interface AppFee {
  readonly bps: Amount;
  readonly label: string;
}

/** Only a program on this machine. The lab asks no exchange itself, whatever somebody writes into this setting. */
function onThisMachine(value: string | undefined): string {
  if (value === undefined) throw new Error('lab.history_unset: set LAB_HISTORY_URL to the practice exchange on this machine');
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username !== '' || url.password !== '')
    throw new Error('lab.history_not_here: LAB_HISTORY_URL must be http://127.0.0.1 with a port');
  return url.origin;
}

export function readSettings(source: Record<string, unknown> = process.env) {
  const env = loadEnv(schema, source);
  if (env.APP_ENV !== 'test' && env.LAB_STOP_AT !== undefined)
    throw new Error('lab.test_setting_outside_test: LAB_STOP_AT needs APP_ENV=test');
  const { LAB_APP_FEE_BPS: bps, LAB_APP_FEE_LABEL: label } = env;
  if ((bps === undefined) !== (label === undefined))
    throw new Error('lab.app_fee_incomplete: set LAB_APP_FEE_BPS and LAB_APP_FEE_LABEL together, or neither');
  const appFee: AppFee | null = bps === undefined || label === undefined ? null : { bps: parseAmount(bps), label };
  return {
    env,
    appFee,
    historyUrl: onThisMachine(env.LAB_HISTORY_URL),
    // Without the front door's public key nobody could be told from anybody else, so there is no start without it.
    signedIn: signedInReader(edgeTrustFromEnv(env), env.SERVICE_NAME),
  };
}
export type Settings = ReturnType<typeof readSettings>;
