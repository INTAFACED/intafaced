import { baseEnvSchema, edgeEnvSchema, edgeTrustFromEnv, httpEnvSchema, loadEnv, natsEnvSchema } from '@intafaced/config';
import { hexOf } from '@intafaced/feature-kit';
import { payAmountSchema, ROOMS, toUnits, type Room } from '@intafaced/money-contract';
import type { Most } from '@intafaced/money-contract/rules';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

/** Their dollars are worth nothing. Any other network is refused at the start: real money needs the launch hardening first. */
const TEST_NETWORKS: Readonly<Record<number, string>> = { 84532: 'Base Sepolia' };

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(natsEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-money'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4062),
      DATABASE_URL: z.string().url(),
      DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(2).max(50).default(4)),
      /** The node of the network the wallets are on. NO DEFAULT money.network_unset */
      MONEY_RPC_URL: blankable(z.string().url().optional()),
      MONEY_CHAIN_ID: blankable(z.coerce.number().int().default(84532)),
      /** The dollars in the app's wallet, by their contract. NO DEFAULT money.network_unset */
      MONEY_TOKEN: blankable(
        z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      /**
       * The parts of the app that take their promises here, by name and with a comma between them. Nobody gets a yes before each of them has said what it
       * had promised already: a part that isn't on the list and pays from the same wallet would promise the same dollar again. NO DEFAULT money.rooms_unset
       */
      MONEY_ROOMS: blankable(z.string().optional()),
      /** The most dollars that may leave one person in 24 hours, by the card, the bank, to people and from the wallet together. Blank: no limit of ours. */
      MONEY_DAY_MOST: blankable(payAmountSchema.optional()),
      /** How far somebody may raise their own, which then counts 24 hours after they ask. Blank: nobody gets above MONEY_DAY_MOST. */
      MONEY_DAY_RAISED_MOST: blankable(payAmountSchema.optional()),
      /** The same for money that is set aside for bills, which counts for itself. */
      MONEY_BILLS_MOST: blankable(payAmountSchema.optional()),
      /** Where svc-notify hears what people have to know of their money. Blank: nobody is told, and everything else goes on. NO DEFAULT money.events_unset, once MONEY_DAY_RAISED_MOST is set */
      NATS_URL: blankable(z.string().trim().min(1).optional()),
      MONEY_POLL_MS: blankable(z.coerce.number().int().min(20).max(60_000).default(2_000)),
      /** Who knows whether somebody has frozen everything of theirs. NO DEFAULT money.identity_unset */
      IDENTITY_URL: blankable(z.string().url().optional()),
      /** Who knows whether somebody lost a device or an address on which they hear of their money. NO DEFAULT money.notify_unset, once MONEY_DAY_RAISED_MOST is set */
      NOTIFY_URL: blankable(z.string().url().optional()),
      INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
      INTERNAL_SERVICE_BODY_BIND: blankable(z.enum(['accept-both', 'require']).optional()),
      S2S_AUTH_MODE: blankable(z.string().optional()),
      S2S_KEYRING: blankable(z.string().optional()),
      S2S_SIGNING_KID: blankable(z.string().optional()),
      S2S_SIGNING_KEY: blankable(z.string().optional()),
      /** Who is signed in, as the app's front door says it. */
      EDGE_PRINCIPAL_PUBLIC_KEY: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_PUBLIC_KEY),
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: blankable(edgeEnvSchema.shape.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
    }),
  );

function roomsOf(text: string | undefined): readonly Room[] {
  const named = new Set((text ?? '').split(',').flatMap((name) => name.trim() || []));
  const rooms = ROOMS.filter((room) => named.has(room));
  if (rooms.length === 0 || rooms.length !== named.size)
    throw new Error(`money.rooms_unset: MONEY_ROOMS names who pays from the wallets, of ${ROOMS.join(', ')}`);
  return rooms;
}

const unitsOf = (amount: string | undefined): bigint | null => (amount === undefined ? null : toUnits(amount));

function mostOf(env: { MONEY_DAY_MOST?: string; MONEY_DAY_RAISED_MOST?: string; MONEY_BILLS_MOST?: string }): Most {
  const most = { day: unitsOf(env.MONEY_DAY_MOST), raised: unitsOf(env.MONEY_DAY_RAISED_MOST), bills: unitsOf(env.MONEY_BILLS_MOST) };
  if (most.raised !== null && (most.day === null || most.raised < most.day))
    throw new Error('money.raise_refused: MONEY_DAY_RAISED_MOST is what MONEY_DAY_MOST can be raised to, so it is never the lower one');
  return most;
}

export function readSettings() {
  const env = loadEnv(schema);
  const { MONEY_RPC_URL: node, MONEY_TOKEN: token, MONEY_CHAIN_ID: chainId } = env;
  const name = TEST_NETWORKS[chainId];
  if (name === undefined) throw new Error('money.network_refused: only a test network, whose money is worth nothing');
  if (node === undefined || token === undefined)
    throw new Error('money.network_unset: MONEY_RPC_URL and MONEY_TOKEN say where the dollars are');
  if (env.IDENTITY_URL === undefined || env.INTERNAL_SERVICE_SECRET === undefined)
    throw new Error('money.identity_unset: IDENTITY_URL and INTERNAL_SERVICE_SECRET say who knows whether somebody froze everything');
  if (env.MONEY_DAY_RAISED_MOST !== undefined && env.NOTIFY_URL === undefined)
    throw new Error(
      'money.notify_unset: NOTIFY_URL says who knows whether the owner of an account can hear of a raise, so without it nobody gets one',
    );
  if (env.MONEY_DAY_RAISED_MOST !== undefined && env.NATS_URL === undefined)
    throw new Error('money.events_unset: NATS_URL says where the owner of an account hears of a raise, so without it nobody gets one');
  return {
    env,
    notify: env.NOTIFY_URL,
    identity: { url: env.IDENTITY_URL, secret: env.INTERNAL_SERVICE_SECRET },
    trust: edgeTrustFromEnv(env),
    rooms: roomsOf(env.MONEY_ROOMS),
    most: mostOf(env),
    network: { node, token: hexOf(token.toLowerCase()), chainId, name },
  };
}
export type Settings = ReturnType<typeof readSettings>;
