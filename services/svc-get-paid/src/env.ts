import { readFileSync } from 'node:fs';
import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv, natsEnvSchema } from '@intafaced/config';
import { fieldOf, hexOf } from '@intafaced/feature-kit';
import { TEST_NETWORKS } from '@intafaced/get-paid-contract';
import { REAL_DOLLARS } from '@intafaced/get-paid-contract/real-dollars';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const url = blankable(z.string().url().optional());

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(natsEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-get-paid'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4064),
      DATABASE_URL: z.string().url(),
      DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(2).max(50).default(4)),
      /** The node of the network the wallets are on. NO DEFAULT get_paid.network_unset */
      GET_PAID_RPC_URL: url,
      GET_PAID_CHAIN_ID: blankable(z.coerce.number().int().default(84532)),
      /** The dollars, by their contract. NO DEFAULT get_paid.network_unset */
      GET_PAID_TOKEN: blankable(
        z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      /** Where trading pays out from on this network: the exchange's own addresses, with commas between them, or `none` where it pays nothing out here. NO DEFAULT get_paid.trading_pays_from_unset */
      GET_PAID_TRADING_PAYS_FROM: blankable(
        z
          .string()
          .regex(/^(none|0x[0-9a-fA-F]{40}(,0x[0-9a-fA-F]{40})*)$/)
          .optional(),
      ),
      GET_PAID_COIN: blankable(z.string().default('USDC')),
      /** Where a transaction can be looked at: `<this>/tx/<hash>`. Blank: nowhere. */
      GET_PAID_EXPLORER: url,
      /** A JSON file outside the repository: `relayer` pays the network's fees, `telegram` and `discord` are the doorman's keys there, `discord_secret` shows Discord that a code came back to us. Blank: nothing goes out, except in practice, where each start makes a `relayer`. */
      GET_PAID_KEY_FILE: blankable(z.string().optional()),
      /** `on`: the network is Anvil on this machine, so fees, practice dollars and one-minute months come from it. NO DEFAULT: blank is off. */
      GET_PAID_PRACTICE: blankable(z.enum(['on']).optional()),
      /** `buyer`: whoever pays once without an account sends it from their own wallet, with no key of ours in it. What a seller gives back is sent by `relayer`, and only where there is none by their own wallet. Blank: we send both. Months always need us. */
      GET_PAID_SENDS: blankable(z.enum(['us', 'buyer']).default('us')),
      GET_PAID_POLL_MS: blankable(z.coerce.number().int().min(20).max(60_000).default(1_000)),
      /** After this long without a trace, what we sent goes out again. The token takes it once. */
      GET_PAID_RETRY_SECONDS: blankable(z.coerce.number().int().min(1).max(3_600).default(20)),
      /** Where the doorman's chats are, and where people open them. The practice town of this machine, or the real ones. Blank: none. */
      GET_PAID_TELEGRAM_API: url,
      GET_PAID_TELEGRAM_LINK: url,
      GET_PAID_DISCORD_API: url,
      GET_PAID_DISCORD_LINK: url,
      /** Our own address, as people see it. Discord sends them back there. */
      GET_PAID_DISCORD_BACK: url,
      /** Practice only: the program that plays the chats and the made-up people. */
      GET_PAID_TOWN_URL: url,
      /** The web shops that may be sent messages: their addresses like `https://shop.example`, with commas between them. Blank: none is, and each asks for itself. */
      GET_PAID_HOOK_ORIGINS: blankable(z.string().optional()),
      /** Who somebody is, and which wallet the app gave them. Both are asked in the name of whoever is signed in. */
      IDENTITY_URL: url,
      /** Who knows whether payments are stopped for everybody: svc-ledger. NO DEFAULT get_paid.stop_unset */
      LEDGER_URL: url,
      PROTOCOL_URL: url,
      /** Where every part of the app that pays from the same wallet promises its payments: svc-money. NO DEFAULT get_paid.money_unset */
      GET_PAID_MONEY_URL: url,
      /** The wallet card uses the shared payment service. Blank keeps this way closed. */
      GET_PAID_PERSONAL_PAY_URL: url,
      /** Where svc-notify hears what sellers have to know. Blank: nobody is told, so another wallet to be paid into counts only where the one of before agrees. */
      NATS_URL: blankable(z.string().trim().min(1).optional()),
      /** Who reads what somebody made on the exchange: svc-trader-record. NO DEFAULT get_paid.trading_unset: blank shows nobody's trading. */
      GET_PAID_RECORD_URL: url,
      /** What svc-identity, svc-bank and svc-money know us by. The one says whether somebody has frozen everything of theirs, the other which sale a card pays. NO DEFAULT get_paid.freeze_unset */
      INTAFACED_BETA_POSTURE: blankable(z.string().optional()),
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

interface Keys {
  readonly relayer: `0x${string}` | null;
  readonly telegram: string | null;
  readonly discord: string | null;
  readonly discordSecret: string | null;
}
/** Errors name the setting and never what is in the file. */
function keysFrom(path: string | undefined): Keys {
  if (path === undefined) return { relayer: null, telegram: null, discord: null, discordSecret: null };
  let file: unknown;
  try {
    file = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('get_paid.key_file_unreadable: the file named by GET_PAID_KEY_FILE is missing or not JSON');
  }
  const text = (name: string): string | null => {
    const value = fieldOf(file, name);
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const relayer = text('relayer');
  if (relayer !== null && !/^0x[0-9a-f]{64}$/.test(relayer)) throw new Error('get_paid.key_file_field: "relayer" in that file is no key');
  return {
    relayer: relayer === null ? null : hexOf(relayer),
    telegram: text('telegram'),
    discord: text('discord'),
    discordSecret: text('discord_secret'),
  };
}
/**
 * On the network of the real dollars it starts only where nothing but the founders' release can let a payment go (real-money.ts): in production, for those
 * dollars, and with every payment sent by the wallet of whoever pays. Without a release it starts all the same, and hands out nothing to sign or to send.
 */
function onlyBehindTheLock(env: z.infer<typeof schema>, token: string, { relayer }: Keys): void {
  const wrong = [
    [env.APP_ENV !== 'prod' || env.INTAFACED_BETA_POSTURE !== undefined, 'only in production, never beside a beta posture'],
    [token !== REAL_DOLLARS.token || env.GET_PAID_COIN !== REAL_DOLLARS.coin, 'GET_PAID_TOKEN isn’t the contract of USDC on Base'],
    [env.GET_PAID_SENDS !== 'buyer' || relayer !== null, 'GET_PAID_SENDS is "buyer", and no key of ours sends anything'],
    [env.GET_PAID_PRACTICE !== undefined || env.GET_PAID_TOWN_URL !== undefined, 'nothing is practised there'],
    [env.GET_PAID_PERSONAL_PAY_URL !== undefined, 'no wallet card pays there'],
  ].find(([is]) => is);
  if (wrong) throw new Error(`get_paid.real_refused: ${String(wrong[1])}`);
}
const isHere = (at: string): boolean => ['127.0.0.1', 'localhost'].includes(new URL(at).hostname);

export function readSettings() {
  const env = loadEnv(schema);
  const { GET_PAID_RPC_URL: node, GET_PAID_TOKEN: token, GET_PAID_CHAIN_ID: chainId } = env;
  const isReal = chainId === REAL_DOLLARS.chainId;
  const network = isReal ? REAL_DOLLARS.network : TEST_NETWORKS[chainId];
  if (network === undefined) throw new Error('get_paid.network_refused: a test network, or Base behind the founders’ lock');
  if (node === undefined || token === undefined)
    throw new Error('get_paid.network_unset: GET_PAID_RPC_URL and GET_PAID_TOKEN say where the dollars are');
  const keys = keysFrom(env.GET_PAID_KEY_FILE);
  if (isReal) onlyBehindTheLock(env, token.toLowerCase(), keys);
  const practice = env.GET_PAID_PRACTICE === 'on';
  if (practice && !isHere(node)) throw new Error('get_paid.practice_refused: practice needs a network of ours on this machine');
  if (env.IDENTITY_URL === undefined || env.PROTOCOL_URL === undefined)
    throw new Error('get_paid.people_unset: IDENTITY_URL and PROTOCOL_URL say who people are');
  // Without it nobody could be paid, and nobody would know why.
  if (env.LEDGER_URL === undefined) throw new Error('get_paid.stop_unset: LEDGER_URL says who knows whether payments are stopped');
  // Without it nothing of anybody with an account could go out, and nobody would know why.
  if (env.INTERNAL_SERVICE_SECRET === undefined)
    throw new Error(
      'get_paid.freeze_unset: INTERNAL_SERVICE_SECRET is what svc-identity asks for before it says whether an account is frozen',
    );
  // Otherwise the same dollar could be promised here and in another part of the app. Only a test of this service alone counts for itself.
  if (env.GET_PAID_MONEY_URL === undefined && env.NODE_ENV !== 'test')
    throw new Error('get_paid.money_unset: GET_PAID_MONEY_URL says where payments from the wallets are promised');
  // Otherwise what people take out of trading would stand on their invoices as a buyer's. Only a test of this service alone can leave it out.
  const paysFrom = env.GET_PAID_TRADING_PAYS_FROM ?? (env.NODE_ENV === 'test' ? 'none' : undefined);
  if (paysFrom === undefined)
    throw new Error('get_paid.trading_pays_from_unset: GET_PAID_TRADING_PAYS_FROM says which addresses trading pays out from');
  const trading = paysFrom === 'none' ? [] : paysFrom.split(',').map((at) => hexOf(at.toLowerCase()));
  const chats = [env.GET_PAID_TELEGRAM_API, env.GET_PAID_DISCORD_API, env.GET_PAID_TOWN_URL].flatMap((at) => at ?? []);
  // Made-up people never write to a real chat, and practice dollars never open a real door.
  if (practice && !chats.every(isHere)) throw new Error('get_paid.practice_refused: in practice the chats are ours too');
  if (!practice && env.GET_PAID_TOWN_URL !== undefined) throw new Error('get_paid.practice_refused: made-up people live in practice only');
  return {
    env,
    practice,
    trust: edgeTrustFromEnv(env),
    network: { node, token: hexOf(token.toLowerCase()), chainId, name: network, explorer: env.GET_PAID_EXPLORER ?? null, trading },
    keys,
    secret: env.INTERNAL_SERVICE_SECRET,
    recordUrl: env.GET_PAID_RECORD_URL ?? null,
    moneyUrl: env.GET_PAID_MONEY_URL ?? null,
    identityUrl: env.IDENTITY_URL,
    ledgerUrl: env.LEDGER_URL,
    protocolUrl: env.PROTOCOL_URL,
  };
}
export type Settings = ReturnType<typeof readSettings>;
