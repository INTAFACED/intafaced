import { baseEnvSchema, httpEnvSchema, loadEnv } from '@intafaced/config';
import { exchangeAddress, exchangeShare, frontDoor } from '@intafaced/feature-kit';
import { parseAmount, type Amount } from '@intafaced/money-math';
import { z } from 'zod';
import { EXCHANGE } from './exchange.js';
import { readSigner, type Signer } from './files/sign.js';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const bps = blankable(
  z
    .string()
    .regex(/^\d{1,3}(\.\d{1,4})?$/)
    .optional(),
);

/**
 * How long to wait before the second look; each later one waits twice as long, up to a minute. Two answers count as two when they are 40 times
 * this apart: two minutes. The random test runs with the same figure, because with another one the seven looks don't reach that far.
 */
export const RECHECK_MS = 3_000;

/** The smallest one that was tried. A record then takes from a quarter of an hour to some hours. */
const SMALLEST_SHARE = 50;

const schema = baseEnvSchema.merge(httpEnvSchema).merge(
  z.object({
    SERVICE_NAME: z.string().default('svc-trader-record'),
    HTTP_HOST: z.string().default('127.0.0.1'),
    HTTP_PORT: z.coerce.number().int().default(4036),
    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(3).max(50).default(10)),
    /** Where people reach this service. The files name it, so that a bank knows where to check them. */
    TRADER_RECORD_PUBLIC_URL: blankable(z.string().url().optional()),
    /** Where the exchange, its explorer, its daily files and Arbitrum are read. Blank: the real one. Anything else must be on this computer. */
    TRADER_RECORD_VENUE_URL: z.string().optional(),
    TRADER_RECORD_EXPLORER_URL: z.string().optional(),
    TRADER_RECORD_APP_FILES_URL: z.string().optional(),
    TRADER_RECORD_ARBITRUM_URL: z.string().optional(),
    /**
     * How much of the exchange's limit this service may use in a minute. The exchange counts everything that runs behind one IP address
     * together. NO DEFAULT trader_record.exchange_share_unset
     */
    TRADER_RECORD_WEIGHT_PER_MINUTE: z.string().optional(),
    /** The address of the front door, or a range. Only from there `x-forwarded-for` says who asks. Blank: nobody is believed. */
    TRADER_RECORD_FRONT_DOOR: z.string().optional(),
    /** New records one caller may start in an hour. */
    TRADER_RECORD_RECORDS_PER_HOUR: blankable(z.coerce.number().int().min(1).max(10_000).default(10)),
    TRADER_RECORD_MAX_FOLLOWED: blankable(z.coerce.number().int().min(0).max(1_000).default(50)),
    TRADER_RECORD_FOLLOW_SECONDS: blankable(z.coerce.number().int().min(1).max(86_400).default(900)),
    /**
     * Records nobody has asked for in so many days are deleted, and with the last one of an address all we hold about it. People are promised
     * 90, so that holds wherever nobody sets another number. It can't be switched off.
     */
    TRADER_RECORD_KEEP_DAYS: blankable(z.coerce.number().int().min(1).max(3_650).default(90)),
    /** How long to wait before a check that did not match is made again on fresh figures. */
    TRADER_RECORD_RECHECK_MS: blankable(z.coerce.number().int().min(0).max(60_000).default(RECHECK_MS)),
    /**
     * INTAFACED's app fee, in basis points of the traded value. Both or none. NO DEFAULT trader_record.our_fee_unset
     */
    TRADER_RECORD_OUR_PERP_FEE_BPS: bps,
    TRADER_RECORD_OUR_SPOT_FEE_BPS: bps,
    /** A JSON file outside the repository: `label`, `test` and `privateKeyPem` (Ed25519). Blank: no signed file is given out. */
    TRADER_RECORD_SIGNING_KEY_FILE: blankable(z.string().optional()),
    TRADER_RECORD_STOP_AT: blankable(z.string().optional()),
  }),
);

export interface OurFee {
  readonly perpBps: Amount;
  readonly spotBps: Amount;
}

export function readSettings() {
  const env = loadEnv(schema);
  const { TRADER_RECORD_OUR_PERP_FEE_BPS: perp, TRADER_RECORD_OUR_SPOT_FEE_BPS: spot } = env;
  const exchange = (value: string | undefined, real: string): string => exchangeAddress(value, real, 'trader_record.venue_not_allowed');
  const venueUrl = exchange(env.TRADER_RECORD_VENUE_URL, EXCHANGE.api);
  const appFilesUrl = exchange(env.TRADER_RECORD_APP_FILES_URL, EXCHANGE.files);
  const explorerUrl = exchange(env.TRADER_RECORD_EXPLORER_URL, EXCHANGE.explorer);
  const arbitrumUrl = exchange(env.TRADER_RECORD_ARBITRUM_URL, EXCHANGE.arbitrum);
  const real: readonly string[] = Object.values(EXCHANGE);
  const weightPerMinute = exchangeShare(env.TRADER_RECORD_WEIGHT_PER_MINUTE, {
    address: venueUrl,
    real: EXCHANGE.api,
    refusal: 'trader_record.exchange_share_invalid',
  });
  if (weightPerMinute !== null && weightPerMinute < SMALLEST_SHARE)
    throw new Error(`trader_record.exchange_share_invalid: at least ${SMALLEST_SHARE}`);
  let ourFee: OurFee | null = null;
  if (perp !== undefined || spot !== undefined) {
    if (perp === undefined || spot === undefined)
      throw new Error(
        'trader_record.our_fee_incomplete: set TRADER_RECORD_OUR_PERP_FEE_BPS and TRADER_RECORD_OUR_SPOT_FEE_BPS together, or neither',
      );
    ourFee = { perpBps: parseAmount(perp), spotBps: parseAmount(spot) };
  }
  const signer: Signer | null = env.TRADER_RECORD_SIGNING_KEY_FILE === undefined ? null : readSigner(env.TRADER_RECORD_SIGNING_KEY_FILE);
  return {
    env,
    signer,
    door: frontDoor(env.TRADER_RECORD_FRONT_DOOR),
    publicUrl: (env.TRADER_RECORD_PUBLIC_URL ?? `http://localhost:${env.HTTP_PORT}`).replace(/\/+$/, ''),
    settings: {
      ourFee,
      venueUrl,
      appFilesUrl,
      explorerUrl,
      arbitrumUrl,
      /** One of them is a stand-in on this computer. Then every file says that it is made up. */
      isMadeUp: [venueUrl, appFilesUrl, explorerUrl, arbitrumUrl].some((url) => !real.includes(url)),
      /** Null: nobody has set it, and nothing is asked of the exchange. */
      weightPerMinute,
      recordsPerHour: env.TRADER_RECORD_RECORDS_PER_HOUR,
      maxFollowed: env.TRADER_RECORD_MAX_FOLLOWED,
      followSeconds: env.TRADER_RECORD_FOLLOW_SECONDS,
      recheckMs: env.TRADER_RECORD_RECHECK_MS,
      keepDays: env.TRADER_RECORD_KEEP_DAYS,
    },
  };
}
export type Settings = ReturnType<typeof readSettings>['settings'];
