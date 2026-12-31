import { baseEnvSchema, httpEnvSchema, loadEnv } from '@intafaced/config';
import { hexOf } from '@intafaced/feature-kit';
import { ROOMS, type Room } from '@intafaced/money-contract';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

/** Their dollars are worth nothing. Any other network is refused at the start: real money needs the launch hardening first. */
const TEST_NETWORKS: Readonly<Record<number, string>> = { 84532: 'Base Sepolia' };

const schema = baseEnvSchema.merge(httpEnvSchema).merge(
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
    MONEY_POLL_MS: blankable(z.coerce.number().int().min(20).max(60_000).default(2_000)),
    INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
    INTERNAL_SERVICE_BODY_BIND: blankable(z.enum(['accept-both', 'require']).optional()),
    S2S_AUTH_MODE: blankable(z.string().optional()),
    S2S_KEYRING: blankable(z.string().optional()),
  }),
);

function roomsOf(text: string | undefined): readonly Room[] {
  const named = new Set((text ?? '').split(',').flatMap((name) => name.trim() || []));
  const rooms = ROOMS.filter((room) => named.has(room));
  if (rooms.length === 0 || rooms.length !== named.size)
    throw new Error(`money.rooms_unset: MONEY_ROOMS names who pays from the wallets, of ${ROOMS.join(', ')}`);
  return rooms;
}

export function readSettings() {
  const env = loadEnv(schema);
  const { MONEY_RPC_URL: node, MONEY_TOKEN: token, MONEY_CHAIN_ID: chainId } = env;
  const name = TEST_NETWORKS[chainId];
  if (name === undefined) throw new Error('money.network_refused: only a test network, whose money is worth nothing');
  if (node === undefined || token === undefined)
    throw new Error('money.network_unset: MONEY_RPC_URL and MONEY_TOKEN say where the dollars are');
  return { env, rooms: roomsOf(env.MONEY_ROOMS), network: { node, token: hexOf(token.toLowerCase()), chainId, name } };
}
export type Settings = ReturnType<typeof readSettings>;
