import { readFileSync } from 'node:fs';
import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv } from '@intafaced/config';
import { fieldOf, hexOf } from '@intafaced/feature-kit';
import { TEST_NETWORKS } from '@intafaced/personal-pay-contract';
import { PRACTICE_HOUSE } from '@intafaced/personal-pay-vault';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const schema = baseEnvSchema.merge(httpEnvSchema).merge(
  z.object({
    SERVICE_NAME: z.string().default('svc-personal-pay'),
    HTTP_HOST: z.string().default('127.0.0.1'),
    HTTP_PORT: z.coerce.number().int().default(4038),
    DATABASE_URL: z.string().url(),
    DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(2).max(50).default(3)),
    /** The node of the network the wallets are on. NO DEFAULT personal_pay.network_unset */
    PERSONAL_PAY_RPC_URL: blankable(z.string().url().optional()),
    PERSONAL_PAY_CHAIN_ID: blankable(z.coerce.number().int().default(84532)),
    /** The dollars in the app's wallet, by their contract. NO DEFAULT personal_pay.network_unset */
    PERSONAL_PAY_TOKEN: blankable(
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .optional(),
    ),
    /** What the app calls these dollars. */
    PERSONAL_PAY_COIN: blankable(z.string().default('USDC')),
    /** Where a transaction can be looked at: `<this>/tx/<hash>`. Blank: nowhere. */
    PERSONAL_PAY_EXPLORER: blankable(z.string().url().optional()),
    /** A JSON file outside the repository, with the key that pays the network's fees in `relayer`. Blank: nothing goes out, and the app says so, except in practice. */
    PERSONAL_PAY_RELAYER_KEY_FILE: blankable(z.string().optional()),
    /** `on`: the network is Anvil on this machine, so the coins for its fees come from it, and no key is kept. NO DEFAULT: blank is off. */
    PERSONAL_PAY_PRACTICE: blankable(z.enum(['on']).optional()),
    /** `on`: a wallet can be paid by its address, and not only a person by name. NO DEFAULT: blank is off. */
    PERSONAL_PAY_ADDRESSES: blankable(z.enum(['on']).optional()),
    /** Where our part of a payment to a partner goes once nothing of it can come back. In practice nobody has the key. NO DEFAULT personal_pay.spends_unset: blank
     * on any other network, and there is no contract for these payments and none is taken. */
    PERSONAL_PAY_HOUSE: blankable(
      z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .optional(),
    ),
    PERSONAL_PAY_POLL_MS: blankable(z.coerce.number().int().min(20).max(60_000).default(2_000)),
    /** After this long without a trace, what we sent goes out again. The token takes it once. */
    PERSONAL_PAY_RETRY_SECONDS: blankable(z.coerce.number().int().min(1).max(3_600).default(30)),
    /** So many blocks lie on top before we say that somebody's dollars are held and ask a partner to pay. Blank: none in practice, and otherwise two. */
    PERSONAL_PAY_BLOCKS_ON_TOP: blankable(z.coerce.number().int().min(0).max(1_000).optional()),
    /** Who somebody is, and which wallet the app gave them. Both are asked in the name of whoever is signed in. */
    IDENTITY_URL: blankable(z.string().url().optional()),
    /** Who knows whether payments are stopped for everybody: svc-ledger. NO DEFAULT personal_pay.stop_unset */
    LEDGER_URL: blankable(z.string().url().optional()),
    PROTOCOL_URL: blankable(z.string().url().optional()),
    /** Where every part of the app that pays from the same wallet promises its payments: svc-money. NO DEFAULT personal_pay.money_unset: blank asks nobody. */
    PERSONAL_PAY_MONEY_URL: blankable(z.string().url().optional()),
    /** What of somebody's savings can pay a part of a payment, asked in their name: svc-savings. NO DEFAULT: blank, and the wallet pays all of it. */
    PERSONAL_PAY_SAVINGS_URL: blankable(z.string().url().optional()),
    /** What our own services know us by: svc-identity, which says whether somebody froze their account, svc-protocol, which says whether a wallet they brought is still theirs, and svc-money. NO DEFAULT personal_pay.freeze_unset */
    INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
    INTERNAL_SERVICE_BODY_BIND: blankable(z.enum(['accept-both', 'require']).optional()),
    S2S_AUTH_MODE: blankable(z.string().optional()),
    S2S_KEYRING: blankable(z.string().optional()),
    S2S_SIGNING_KID: blankable(z.string().optional()),
    S2S_SIGNING_KEY: blankable(z.string().optional()),
    EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
    EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
    EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
  }),
);

/** Errors name the setting and never what is in the file. */
function keyFrom(path: string): `0x${string}` {
  let value: unknown;
  try {
    value = fieldOf(JSON.parse(readFileSync(path, 'utf8')), 'relayer');
  } catch {
    throw new Error('personal_pay.key_file_unreadable: the file named by PERSONAL_PAY_RELAYER_KEY_FILE is missing or not JSON');
  }
  if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/.test(value))
    throw new Error('personal_pay.key_file_field_missing: that file has no "relayer" with a key');
  return hexOf(value);
}

export function readSettings() {
  const env = loadEnv(schema);
  const { PERSONAL_PAY_RPC_URL: node, PERSONAL_PAY_TOKEN: token, PERSONAL_PAY_CHAIN_ID: chainId } = env;
  // Any other is refused at the start: real money needs the launch hardening first.
  const network = TEST_NETWORKS[chainId];
  if (network === undefined) throw new Error('personal_pay.network_refused: only a test network, whose money is worth nothing');
  if (node === undefined || token === undefined)
    throw new Error('personal_pay.network_unset: PERSONAL_PAY_RPC_URL and PERSONAL_PAY_TOKEN say where the dollars are');
  if (env.PERSONAL_PAY_PRACTICE === 'on' && !['127.0.0.1', 'localhost'].includes(new URL(node).hostname))
    throw new Error('personal_pay.practice_refused: practice needs a network of ours on this machine');
  if (env.IDENTITY_URL === undefined || env.PROTOCOL_URL === undefined)
    throw new Error('personal_pay.people_unset: IDENTITY_URL and PROTOCOL_URL say who people are');
  // Without it nobody could be paid, and nobody would know why.
  if (env.LEDGER_URL === undefined) throw new Error('personal_pay.stop_unset: LEDGER_URL says who knows whether payments are stopped');
  const practises = env.PERSONAL_PAY_PRACTICE === 'on';
  const house = practises ? PRACTICE_HOUSE : env.PERSONAL_PAY_HOUSE === undefined ? null : hexOf(env.PERSONAL_PAY_HOUSE.toLowerCase());
  const { PERSONAL_PAY_MONEY_URL: url, INTERNAL_SERVICE_SECRET: word } = env;
  if (word === undefined)
    throw new Error(
      'personal_pay.freeze_unset: without INTERNAL_SERVICE_SECRET svc-identity can’t say whether somebody froze their account',
    );
  // A part out of savings is only safe where the wallet keeps the rest free, which svc-money does.
  if (env.PERSONAL_PAY_SAVINGS_URL !== undefined && url === undefined)
    throw new Error('personal_pay.money_unset: PERSONAL_PAY_SAVINGS_URL needs PERSONAL_PAY_MONEY_URL');
  return {
    env,
    savingsUrl: env.PERSONAL_PAY_SAVINGS_URL ?? null,
    word,
    money: url === undefined ? null : { url, secret: word },
    trust: edgeTrustFromEnv(env),
    network: { node, token: hexOf(token.toLowerCase()), house, chainId, name: network, explorer: env.PERSONAL_PAY_EXPLORER ?? null },
    relayerKey: env.PERSONAL_PAY_RELAYER_KEY_FILE === undefined ? null : keyFrom(env.PERSONAL_PAY_RELAYER_KEY_FILE),
    identityUrl: env.IDENTITY_URL,
    ledgerUrl: env.LEDGER_URL,
    protocolUrl: env.PROTOCOL_URL,
  };
}
export type Settings = ReturnType<typeof readSettings>;
