import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv, s2sEnvSchema } from '@intafaced/config';
import { callerKey } from '@intafaced/contracts/s2s-env';
import { frontDoor, fieldOf, hexOf, lowerHex } from '@intafaced/feature-kit';
import { parseAmount } from '@intafaced/money-math';
import { privateKeyToAccount } from 'viem/accounts';
import type { PrivateKeyAccount } from 'viem';
import { z } from 'zod';
import { deskPlace } from './chain/place.js';
import { MOST_PEOPLE, practicePlace, TEST_NETWORK } from './chain/network.js';
import { accountReader } from './domain/accounts.js';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const list = (text: string): string[] =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

const eth = blankable(
  z
    .string()
    .regex(/^\d{1,9}(\.\d{1,18})?$/, 'an amount of ETH, as a decimal number')
    .optional(),
);

const usdc = blankable(
  z
    .string()
    .regex(/^\d{1,12}(\.\d{1,6})?$/, 'an amount of USDC, as a decimal number')
    .optional(),
);

/** Base calls a block final after 15 to 18 minutes. One that is younger than this cannot be, whatever a node says. */
const FINAL_SECONDS = 600;

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-payout-desk'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4035),
      DATABASE_URL: z.string().url(),
      DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(3).max(50).default(10)),
      /** Where people reach this service. Approval and receipt links carry it. */
      PAYOUT_DESK_PUBLIC_URL: blankable(z.string().url().optional()),
      /** Where INTAFACED's app stands, for whoever wants a new desk while only accounts open one. */
      PAYOUT_DESK_APP_URL: blankable(z.string().url().optional()),
      /** The node that we ask. NO DEFAULT payout_desk.node_unset: blank asks nobody. */
      PAYOUT_DESK_RPC_URL: blankable(z.string().url().optional()),
      /**
       * `on`: people practise here. The network is a program of ours on this machine, every firm gets money that isn't real, and a wallet made in
       * the page is enough. NO DEFAULT: blank is off. Only on the beta, and never together with a real network.
       */
      PAYOUT_DESK_PRACTICE: blankable(z.enum(['on']).optional()),
      /**
       * `on`: this is the desk inside the app. Whoever the app's front door says is signed in opens one, the wallet the app gave them pays, and every
       * payment is promised at svc-money first. The network is the app's own practice chain on this machine. Blank is off, and then the desk stands at an
       * address of its own.
       */
      PAYOUT_DESK_IN_APP: blankable(z.enum(['on']).optional()),
      /** In the app: the dollars in everybody's wallet, by their contract. NO DEFAULT payout_desk.token_unset */
      PAYOUT_DESK_TOKEN: blankable(
        z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      /** In the app: who somebody is, and whether they froze their account (svc-identity). NO DEFAULT payout_desk.room_unset */
      IDENTITY_URL: blankable(z.string().url().optional()),
      /** In the app: which wallet is theirs (svc-protocol). NO DEFAULT payout_desk.room_unset */
      PROTOCOL_URL: blankable(z.string().url().optional()),
      /** In the app: whether payments are stopped for everybody (svc-ledger). NO DEFAULT payout_desk.room_unset */
      LEDGER_URL: blankable(z.string().url().optional()),
      /** In the app: where every payment from the same wallet is promised (svc-money). NO DEFAULT payout_desk.room_unset */
      PAYOUT_DESK_MONEY_URL: blankable(z.string().url().optional()),
      INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
      /**
       * The address of the front door, or a range. Only from there `x-forwarded-for` says who asks. Blank: nobody is believed, and everybody who
       * comes from one address counts as one.
       */
      PAYOUT_DESK_FRONT_DOOR: blankable(z.string().optional()),
      /**
       * How many requests to sign in one caller may make in an hour, and how many desks they may open in a day. A sign-in takes two requests.
       * NO DEFAULT payout_desk.caller_limits_unset
       */
      PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: blankable(z.coerce.number().int().min(2).max(100_000).optional()),
      /** `on`: only somebody who is signed in at INTAFACED opens a new desk. It needs the front door's public key. Blank or `off`: any wallet. */
      PAYOUT_DESK_ACCOUNTS_ONLY: blankable(z.enum(['on', 'off']).default('off')),
      /** INTAFACED's own settings, the same for all of their services: how to check what `svc-edge` says about who is signed in. */
      EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
      PAYOUT_DESK_NEW_DESKS_PER_DAY: blankable(z.coerce.number().int().min(1).max(100_000).optional()),
      /** Our payout contract. Its code is compared with ours at boot. NO DEFAULT payout_desk.contract_unset */
      PAYOUT_DESK_CONTRACT: blankable(
        z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      /**
       * The most people in one payout (at most 400, which is what fits in one transaction), and the most USDC for one person and for one
       * payout, whatever firm it is. The owner sets it. NO DEFAULT payout_desk.limits_unset
       */
      PAYOUT_DESK_MAX_PEOPLE: blankable(z.coerce.number().int().min(1).max(MOST_PEOPLE).optional()),
      PAYOUT_DESK_MAX_USDC_PER_PERSON: usdc,
      PAYOUT_DESK_MAX_USDC_PER_PAYOUT: usdc,
      /** From this much in one payout on, two people have to approve, whatever firm it is. Blank: each firm decides that for itself. */
      PAYOUT_DESK_TWO_APPROVERS_FROM: usdc,
      /** How long an approval stays good after it was asked for. */
      PAYOUT_DESK_APPROVAL_SECONDS: blankable(z.coerce.number().int().min(10).max(604_800).default(86_400)),
      /** Blocks one log request may cover. The public Base Sepolia node allows 200. */
      PAYOUT_DESK_LOG_RANGE: blankable(z.coerce.number().int().min(1).max(10_000).default(200)),
      /**
       * How much older than the newest block a payout's block must be, in seconds by the blocks' own time, before we say "paid". The owner
       * sets it. NO DEFAULT payout_desk.paid_after_unset. Never more than a block needs to become final: then nothing would ever be over.
       */
      PAYOUT_DESK_PAID_AFTER_SECONDS: blankable(z.coerce.number().int().min(1).optional()),
      /** A JSON file outside the repository, with a random `serverSecret` of at least 32 characters. */
      PAYOUT_DESK_SECRET_FILE: blankable(z.string().optional()),
      /** A JSON file outside the repository and the field in it that holds the relayer's key. Blank: firms submit themselves. */
      PAYOUT_DESK_RELAYER_KEY_FILE: blankable(z.string().optional()),
      // Not `relayer`: that is the checkout's, and one account cannot serve two programs that each count its transactions.
      PAYOUT_DESK_RELAYER_KEY_FIELD: blankable(z.string().default('payout_relayer')),
      /**
       * The most gas one transaction may take, and the most ETH we spend on fees in 24 hours: in all, and for one firm.
       * NO DEFAULT payout_desk.relay_limits_unset
       */
      PAYOUT_DESK_RELAY_MAX_GAS: blankable(z.coerce.number().int().min(200_000).max(16_777_216).optional()),
      PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY: eth,
      PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: eth,
      PAYOUT_DESK_POLL_MS: blankable(z.coerce.number().int().min(50).max(60_000).default(2_000)),
      PAYOUT_DESK_RELAY_RETRY_SECONDS: blankable(z.coerce.number().int().min(1).max(3_600).default(30)),
      PAYOUT_DESK_RELAY_BUMP_SECONDS: blankable(z.coerce.number().int().min(1).max(3_600).default(60)),
      PAYOUT_DESK_WEBHOOK_RETRY_SECONDS: blankable(
        z
          .string()
          .regex(/^\d{1,6}(,\d{1,6})*$/)
          .default('5,30,120,600,3600,21600,86400'),
      ),
      /** Local try-out and tests only: `host:port` pairs that webhooks may reach although they are private. */
      PAYOUT_DESK_TEST_WEBHOOK_HOSTS: blankable(z.string().default('')),
      /** Local try-out only: a local node whose unlocked test accounts the pages may use as a wallet. */
      PAYOUT_DESK_TEST_WALLET_RPC: blankable(z.string().url().optional()),
      /** Tests, local try-out and practice only: a local chain calls a block final after a number of blocks, however young it is. */
      PAYOUT_DESK_TEST_FINAL_SECONDS: blankable(z.coerce.number().int().min(0).max(FINAL_SECONDS).optional()),
      PAYOUT_DESK_STOP_AT: blankable(z.string().optional()),
    }),
  );

/** One field of a key file. Errors name the variable and the field, never what is in the file. */
function secretFrom(variable: string, path: string, field: string): string {
  let value: unknown;
  try {
    value = fieldOf(JSON.parse(readFileSync(path, 'utf8')), field);
  } catch {
    throw new Error(`payout_desk.key_file_unreadable: the file named by ${variable} is missing or not JSON`);
  }
  if (typeof value !== 'string') throw new Error(`payout_desk.key_file_field_missing: the file named by ${variable} has no "${field}"`);
  return value;
}

/** In the app nobody keeps a file for these: they follow from a secret that the machine has already, and what they can do there is worth nothing. */
const practiceSecret = (what: 'server' | 'relayer', secret: string): string =>
  createHmac('sha256', secret).update(`intafaced/payout-desk/practice/${what}`).digest('hex');

/** A node of our own on this machine. */
const isOwnNode = (url: string): boolean => {
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' && hostname === '127.0.0.1';
};

type Env = z.infer<typeof schema>;
/** Everything that the desk needs as a room of the app. It starts with all of it or not at all: without one of them it would pay unasked. */
function roomOf(env: Env, local: boolean) {
  if (env.PAYOUT_DESK_IN_APP !== 'on') return null;
  const { PAYOUT_DESK_TOKEN: token, INTERNAL_SERVICE_SECRET: secret, PAYOUT_DESK_MONEY_URL: money } = env;
  const { IDENTITY_URL: identity, PROTOCOL_URL: protocol, LEDGER_URL: ledger } = env;
  if (!local || env.PAYOUT_DESK_RPC_URL === undefined || !isOwnNode(env.PAYOUT_DESK_RPC_URL))
    throw new Error(
      'payout_desk.in_app_refused: PAYOUT_DESK_IN_APP runs only with a network of our own on this machine, in dev and in tests',
    );
  if (env.PAYOUT_DESK_PRACTICE === 'on')
    throw new Error(
      'payout_desk.in_app_refused: PAYOUT_DESK_PRACTICE gives money to made-up wallets, and in the app people have their own',
    );
  if (token === undefined) throw new Error('payout_desk.token_unset: PAYOUT_DESK_TOKEN says which dollars are in the wallets of the app');
  if (secret === undefined || money === undefined || identity === undefined || protocol === undefined || ledger === undefined)
    throw new Error(
      'payout_desk.room_unset: in the app it needs PAYOUT_DESK_MONEY_URL, IDENTITY_URL, PROTOCOL_URL, LEDGER_URL and INTERNAL_SERVICE_SECRET',
    );
  return {
    token: lowerHex(token),
    secret,
    money,
    identity,
    protocol,
    ledger,
    s2s: callerKey(env, 'svc-payout-desk'),
    trust: edgeTrustFromEnv(env),
  };
}
export type RoomSettings = NonNullable<ReturnType<typeof roomOf>>;

export function readSettings() {
  const env = loadEnv(schema);
  const practice = env.PAYOUT_DESK_PRACTICE === 'on';
  const local = env.APP_ENV === 'dev' || env.APP_ENV === 'test';
  const room = roomOf(env, local);
  // The beta's own room for it says `dev`. Anywhere else `loadEnv` refuses a chain of this machine as well.
  if (practice && !local)
    throw new Error(
      'practice.outside_the_beta: PAYOUT_DESK_PRACTICE runs in the practice of the beta, in dev and in tests, and nowhere else',
    );
  if (env.PAYOUT_DESK_RPC_URL === undefined)
    throw new Error('payout_desk.node_unset: set PAYOUT_DESK_RPC_URL to the node that this service asks. Without it nobody is asked');
  if (practice && !isOwnNode(env.PAYOUT_DESK_RPC_URL))
    throw new Error(
      'practice.with_a_real_network: PAYOUT_DESK_PRACTICE runs only with a network of our own on this machine (PAYOUT_DESK_RPC_URL)',
    );
  if (env.PAYOUT_DESK_PAID_AFTER_SECONDS === undefined)
    throw new Error(`payout_desk.paid_after_unset: set PAYOUT_DESK_PAID_AFTER_SECONDS (how many seconds before we say "paid")`);
  if (env.PAYOUT_DESK_PAID_AFTER_SECONDS > FINAL_SECONDS)
    throw new Error(
      `payout_desk.paid_after_too_long: PAYOUT_DESK_PAID_AFTER_SECONDS may be ${FINAL_SECONDS} at most. The network calls a block final after about 15 minutes, and with a longer wait no payout would ever become final`,
    );
  const contract = env.PAYOUT_DESK_CONTRACT === undefined ? room && deskPlace(room.token).address : lowerHex(env.PAYOUT_DESK_CONTRACT);
  if (contract === null)
    throw new Error('payout_desk.contract_unset: set PAYOUT_DESK_CONTRACT to the address of the payout contract on this network');
  const limits = {
    people: env.PAYOUT_DESK_MAX_PEOPLE ?? 0,
    perPerson: parseAmount(env.PAYOUT_DESK_MAX_USDC_PER_PERSON ?? '0'),
    perPayout: parseAmount(env.PAYOUT_DESK_MAX_USDC_PER_PAYOUT ?? '0'),
    twoApproversFrom: env.PAYOUT_DESK_TWO_APPROVERS_FROM === undefined ? null : parseAmount(env.PAYOUT_DESK_TWO_APPROVERS_FROM),
  };
  if (limits.people <= 0 || limits.perPerson <= 0n || limits.perPayout <= 0n)
    throw new Error(
      'payout_desk.limits_unset: set PAYOUT_DESK_MAX_PEOPLE, PAYOUT_DESK_MAX_USDC_PER_PERSON and PAYOUT_DESK_MAX_USDC_PER_PAYOUT, ' +
        'each more than zero',
    );
  if (env.PAYOUT_DESK_SECRET_FILE === undefined && room === null)
    throw new Error('payout_desk.secret_unset: set PAYOUT_DESK_SECRET_FILE to a JSON file with a "serverSecret"');
  if (!local && (env.PAYOUT_DESK_TEST_WEBHOOK_HOSTS !== '' || env.PAYOUT_DESK_TEST_WALLET_RPC !== undefined))
    throw new Error('payout_desk.test_setting_refused: the test wallet and test webhook hosts exist only with APP_ENV dev or test');
  if (!local && env.PAYOUT_DESK_TEST_FINAL_SECONDS !== undefined)
    throw new Error('payout_desk.test_setting_refused: how old a final block must be can only be changed with APP_ENV dev or test');
  if (
    env.PAYOUT_DESK_TEST_WALLET_RPC !== undefined &&
    !['127.0.0.1', 'localhost'].includes(new URL(env.PAYOUT_DESK_TEST_WALLET_RPC).hostname)
  )
    throw new Error('payout_desk.test_setting_refused: the test wallet needs a node on this machine');
  const secret =
    env.PAYOUT_DESK_SECRET_FILE === undefined
      ? practiceSecret('server', room?.secret ?? '')
      : secretFrom('PAYOUT_DESK_SECRET_FILE', env.PAYOUT_DESK_SECRET_FILE, 'serverSecret');
  if (secret.length < 32) throw new Error('payout_desk.secret_too_short: "serverSecret" needs at least 32 characters');

  const [signInRequestsPerHour, newDesksPerDay] = [env.PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR, env.PAYOUT_DESK_NEW_DESKS_PER_DAY];
  if (signInRequestsPerHour === undefined || newDesksPerDay === undefined)
    throw new Error(
      'payout_desk.caller_limits_unset: set PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR and PAYOUT_DESK_NEW_DESKS_PER_DAY, how much one caller may do',
    );

  const accountsOnly = env.PAYOUT_DESK_ACCOUNTS_ONLY === 'on';
  const accountOf = env.EDGE_PRINCIPAL_PUBLIC_KEY === undefined ? null : accountReader(edgeTrustFromEnv(env), env.SERVICE_NAME);
  if (accountsOnly && accountOf === null)
    throw new Error(
      'payout_desk.front_door_key_unset: PAYOUT_DESK_ACCOUNTS_ONLY needs EDGE_PRINCIPAL_PUBLIC_KEY, or nobody could open a desk',
    );

  let relayer: PrivateKeyAccount | null = room && privateKeyToAccount(hexOf(`0x${practiceSecret('relayer', room.secret)}`));
  if (env.PAYOUT_DESK_RELAYER_KEY_FILE !== undefined) {
    const key = secretFrom('PAYOUT_DESK_RELAYER_KEY_FILE', env.PAYOUT_DESK_RELAYER_KEY_FILE, env.PAYOUT_DESK_RELAYER_KEY_FIELD);
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('payout_desk.relayer_key_invalid: the relayer key is not a private key');
    relayer = privateKeyToAccount(hexOf(key));
  }
  // ETH has 18 decimals, as many as our exact amounts: the scaled number is wei.
  const wei = (text: string | undefined): bigint => (text === undefined ? 0n : parseAmount(text));
  const relayLimits = {
    maxGas: BigInt(env.PAYOUT_DESK_RELAY_MAX_GAS ?? 0),
    perDay: wei(env.PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY),
    perFirmPerDay: wei(env.PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY),
  };
  if (relayer !== null && Object.values(relayLimits).some((limit) => limit <= 0n))
    throw new Error(
      'payout_desk.relay_limits_unset: a relayer needs PAYOUT_DESK_RELAY_MAX_GAS, PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY and ' +
        '..._PER_FIRM_PER_DAY, each more than zero',
    );
  const publicUrl = (env.PAYOUT_DESK_PUBLIC_URL ?? `http://localhost:${env.HTTP_PORT}`).replace(/\/+$/, '');
  return {
    env,
    practice,
    node: env.PAYOUT_DESK_RPC_URL,
    relayer,
    contract,
    room,
    settings: {
      publicUrl,
      place: practice ? practicePlace(publicUrl) : TEST_NETWORK,
      paidAfterSeconds: env.PAYOUT_DESK_PAID_AFTER_SECONDS,
      finalSeconds: env.PAYOUT_DESK_TEST_FINAL_SECONDS ?? FINAL_SECONDS,
      approvalSeconds: env.PAYOUT_DESK_APPROVAL_SECONDS,
      limits,
      secret,
      webhookTestHosts: list(env.PAYOUT_DESK_TEST_WEBHOOK_HOSTS),
      webhookRetrySeconds: list(env.PAYOUT_DESK_WEBHOOK_RETRY_SECONDS).map(Number),
      relayRetrySeconds: env.PAYOUT_DESK_RELAY_RETRY_SECONDS,
      relayBumpSeconds: env.PAYOUT_DESK_RELAY_BUMP_SECONDS,
      relayLimits,
      door: frontDoor(env.PAYOUT_DESK_FRONT_DOOR),
      accountsOnly,
      appUrl: env.PAYOUT_DESK_APP_URL?.replace(/\/+$/, '') ?? null,
      accountOf: accountOf ?? (() => null),
      callerLimits: { signInRequestsPerHour, newDesksPerDay },
    },
  };
}
