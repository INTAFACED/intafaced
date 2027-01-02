import { readFileSync } from 'node:fs';
import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv, s2sEnvSchema } from '@intafaced/config';
import { callerKey } from '@intafaced/contracts/s2s-env';
import { fieldOf, hexOf, lowerHex } from '@intafaced/feature-kit';
import { toUnits } from '@intafaced/money-contract';
import { practiceKey } from '@intafaced/savings-pool';
import type { Hex } from 'viem';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const amount = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const seconds = (least: number, most: number) => z.coerce.number().int().min(least).max(most);

/** Dollars there are worth nothing. Any other network is refused at the start: real money needs the launch hardening first. */
const TEST_NETWORKS: Readonly<Record<number, string>> = { 84532: 'Base Sepolia', 31337: 'Local network' };

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-savings'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4067),
      DATABASE_URL: z.string().url(),
      /** Whoever has the turn to send, or to look after the practice pools, holds one of them all that time. */
      DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(3).max(50).default(4)),
      /** The node of the network the wallets are on. NO DEFAULT savings.network_unset */
      SAVINGS_RPC_URL: blankable(z.string().url().optional()),
      SAVINGS_CHAIN_ID: blankable(z.coerce.number().int().default(84532)),
      /** The dollars in the app's wallet, by their contract. NO DEFAULT savings.network_unset */
      SAVINGS_TOKEN: blankable(address.optional()),
      SAVINGS_COIN: blankable(z.string().default('USDC')),
      /** Where a transaction can be looked at: `<this>/tx/<hash>`. Blank: nowhere. */
      SAVINGS_EXPLORER: blankable(z.string().url().optional()),
      /** `on`: the network is Anvil on this machine. Each person gets a pool of their own there, whose borrower is a program of ours. Blank is off. */
      SAVINGS_PRACTICE: blankable(z.enum(['on']).optional()),
      /** Outside practice: the pool the money lies in (ERC-4626 with ERC-2612). NO DEFAULT savings.pool_unset */
      SAVINGS_POOL: blankable(address.optional()),
      /** From this block on the pool and our contract are read. */
      SAVINGS_FROM_BLOCK: blankable(z.coerce.number().int().min(0).default(0)),
      /** A JSON file outside the repository, with the key that moves what people signed in `runner`. In practice it isn't needed. */
      SAVINGS_RUNNER_KEY_FILE: blankable(z.string().optional()),
      SAVINGS_POLL_MS: blankable(seconds(20, 60_000).default(2_000)),
      /** After this long without a trace, what we sent goes out again. Our contract takes it once. */
      SAVINGS_RETRY_SECONDS: blankable(seconds(1, 3_600).default(30)),
      /** So long a move may take. After that it never happens. */
      SAVINGS_MOVE_SECONDS: blankable(seconds(20, 3_600).default(180)),
      /** So long money lies in the wallet before it goes into savings, and nothing goes in so soon after something came out. TEST value. */
      SAVINGS_SETTLE_SECONDS: blankable(seconds(0, 86_400).default(600)),
      /** Whoever asked for money to pay with has surely paid after this long, once they have switched it on anew since. TEST value. */
      SAVINGS_PAYING_SECONDS: blankable(seconds(0, 3_600).default(120)),
      /** Less than this never moves by itself: the network's fee would be more than a week brings. TEST value. */
      SAVINGS_LEAST: blankable(amount.default('10')),
      /** The least we offer to keep as cash. TEST value. */
      SAVINGS_KEEP_FLOOR: blankable(amount.default('100')),
      /** Nobody can have more than this in savings. TEST value. */
      SAVINGS_MOST: blankable(amount.default('10000')),
      /** So long a plan puts money in. Coming out has no end. */
      SAVINGS_DAYS: blankable(seconds(1, 730).default(365)),
      /** Which wallet the app gave somebody, asked in their own name. NO DEFAULT savings.wallets_unset */
      PROTOCOL_URL: blankable(z.string().url().optional()),
      /** Where every part of the app that pays from the same wallet promises its payments: svc-money. NO DEFAULT savings.money_unset */
      SAVINGS_MONEY_URL: blankable(z.string().url().optional()),
      /** Whether somebody froze their account: svc-identity. NO DEFAULT savings.identity_unset */
      IDENTITY_URL: blankable(z.string().url().optional()),
      INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
      INTERNAL_SERVICE_BODY_BIND: blankable(z.enum(['accept-both', 'require']).optional()),
      EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
    }),
  );

/** Errors name the setting and never what is in the file. */
function keyFrom(path: string): Hex {
  let value: unknown;
  try {
    value = fieldOf(JSON.parse(readFileSync(path, 'utf8')), 'runner');
  } catch {
    throw new Error('savings.key_file_unreadable: the file named by SAVINGS_RUNNER_KEY_FILE is missing or not JSON');
  }
  if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/.test(value))
    throw new Error('savings.key_file_field_missing: that file has no "runner" with a key');
  return hexOf(value);
}

export function readSettings() {
  const env = loadEnv(schema);
  const {
    SAVINGS_RPC_URL: node,
    SAVINGS_TOKEN: token,
    SAVINGS_CHAIN_ID: chainId,
    SAVINGS_MONEY_URL: url,
    INTERNAL_SERVICE_SECRET: secret,
  } = env;
  const name = TEST_NETWORKS[chainId];
  if (name === undefined) throw new Error('savings.network_refused: only a test network, whose money is worth nothing');
  if (node === undefined || token === undefined)
    throw new Error('savings.network_unset: SAVINGS_RPC_URL and SAVINGS_TOKEN say where the dollars are');
  const practice = env.SAVINGS_PRACTICE === 'on';
  if (practice && !['127.0.0.1', 'localhost'].includes(new URL(node).hostname))
    throw new Error('savings.practice_refused: practice needs a network of ours on this machine');
  if (practice === (env.SAVINGS_POOL !== undefined))
    throw new Error('savings.pool_unset: SAVINGS_POOL says where the money lies, or SAVINGS_PRACTICE is on and nobody names one');
  if (env.PROTOCOL_URL === undefined) throw new Error('savings.wallets_unset: PROTOCOL_URL says which wallet is whose');
  // The same dollar must never be in a payment and on its way into savings, so there is no way to do without it.
  if (url === undefined || secret === undefined)
    throw new Error('savings.money_unset: SAVINGS_MONEY_URL and INTERNAL_SERVICE_SECRET say where payments from the wallet are promised');
  // Money that goes on moving for somebody who froze their account would be the one thing they were told doesn't happen.
  if (env.IDENTITY_URL === undefined) throw new Error('savings.identity_unset: IDENTITY_URL says whether somebody froze their account');
  if (!practice && env.SAVINGS_RUNNER_KEY_FILE === undefined)
    throw new Error('savings.runner_unset: SAVINGS_RUNNER_KEY_FILE names who moves what people signed');
  return {
    env,
    trust: edgeTrustFromEnv(env),
    money: { url, secret },
    identity: { url: env.IDENTITY_URL, secret },
    s2s: callerKey(env, 'svc-savings'),
    network: { node, chainId, name, token: lowerHex(token), explorer: env.SAVINGS_EXPLORER ?? null },
    pool: env.SAVINGS_POOL === undefined ? null : lowerHex(env.SAVINGS_POOL),
    // People sign for one runner, so in practice too it has to be the same one after each start.
    runnerKey: env.SAVINGS_RUNNER_KEY_FILE === undefined ? practiceKey('runner', secret) : keyFrom(env.SAVINGS_RUNNER_KEY_FILE),
    borrowerKey: practice ? practiceKey('borrower', secret) : null,
    protocolUrl: env.PROTOCOL_URL,
    least: toUnits(env.SAVINGS_LEAST),
    keepFloor: toUnits(env.SAVINGS_KEEP_FLOOR),
    most: toUnits(env.SAVINGS_MOST),
  };
}
export type Settings = ReturnType<typeof readSettings>;
