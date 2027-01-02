import {
  baseEnvSchema,
  edgeEnvSchema,
  edgeTrustFromEnv,
  httpEnvSchema,
  isProductionPosture,
  loadEnv,
  s2sEnvSchema,
} from '@intafaced/config';
import { callerKey } from '@intafaced/contracts/s2s-env';
import { lowerHex } from '@intafaced/feature-kit';
import { knownFee } from '@intafaced/onchain-desk-contract/signed';
import { isAddress } from 'viem';
import { z } from 'zod';

/** Compose files pass an unset variable as an empty string. */
const blankable = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);
const address = z.string().refine((v) => isAddress(v, { strict: false }), 'an address');

const addresses = z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()) : v), z.array(address));

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-onchain-desk'),
      HTTP_HOST: z.string().default('127.0.0.1'),
      HTTP_PORT: z.coerce.number().int().default(4039),
      DATABASE_URL: z.string().url(),
      DATABASE_POOL_MAX: blankable(z.coerce.number().int().min(3).max(50).default(10)),
      ONCHAIN_DESK_RPC_URL: blankable(z.string().url().default('https://ethereum-sepolia-rpc.publicnode.com')),
      ONCHAIN_DESK_ORDER_BOOK_URL: blankable(z.string().url().default('https://api.cow.fi/sepolia')),
      /**
       * svc-identity, asked right before anything new goes out whether its owner froze their account, and the word it knows us by.
       * NO DEFAULT onchain_desk.identity_unset
       */
      IDENTITY_URL: blankable(z.string().url().optional()),
      INTERNAL_SERVICE_SECRET: blankable(z.string().min(32).optional()),
      INTERNAL_SERVICE_BODY_BIND: blankable(z.enum(['accept-both', 'require']).optional()),
      /** Blocks one log request may cover. */
      ONCHAIN_DESK_LOG_RANGE: blankable(z.coerce.number().int().min(20).max(10_000).default(1_000)),
      /** Where to begin reading the first time: at or before the block of the first order. NO DEFAULT onchain_desk.start_block_unset */
      ONCHAIN_DESK_START_BLOCK: blankable(z.coerce.bigint().min(0n).optional()),
      /** Earlier versions of our contract for repeated orders, with commas between them. Their orders keep running and can be stopped, no new ones are made. */
      ONCHAIN_DESK_OLD_REPEAT_ORDERS: blankable(addresses.default([])),
      /**
       * Our fee on every trade in hundredths of a percent, and who gets it. 0 is a decision too, so it must be written down.
       * NO DEFAULT onchain_desk.fee_unset
       */
      ONCHAIN_DESK_FEE_BPS: blankable(z.coerce.number().int().min(0).max(100).optional()),
      ONCHAIN_DESK_FEE_RECIPIENT: blankable(address.optional()),
      /**
       * An order this far below the Chainlink value is refused, in hundredths of a percent.
       * NO DEFAULT onchain_desk.price_limit_unset
       */
      ONCHAIN_DESK_MAX_OFF_MARKET_BPS: blankable(z.coerce.number().int().min(1).max(5_000).optional()),
      /** Blocks, a trade's own included, before the screen shows it. Nobody is paid because of it. */
      ONCHAIN_DESK_CONFIRMATIONS: blankable(z.coerce.number().int().min(1).max(100).default(2)),
      ONCHAIN_DESK_POLL_MS: blankable(z.coerce.number().int().min(50).max(60_000).default(6_000)),
      ONCHAIN_DESK_RETRY_SECONDS: blankable(z.coerce.number().int().min(1).max(600).default(10)),
      ONCHAIN_DESK_RELAY: blankable(z.enum(['on', 'off']).default('on')),
      /** Requests that cost us something elsewhere: for one person, and for everybody together, in a minute. */
      ONCHAIN_DESK_REQUESTS_PER_MINUTE: blankable(z.coerce.number().int().min(1).max(10_000).default(30)),
      ONCHAIN_DESK_REQUESTS_PER_MINUTE_IN_ALL: blankable(z.coerce.number().int().min(1).max(100_000).default(1_500)),
      /** The same for reading a wallet and for ending an order. The page reads every three seconds. */
      ONCHAIN_DESK_READS_PER_MINUTE: blankable(z.coerce.number().int().min(1).max(100_000).default(120)),
      ONCHAIN_DESK_READS_PER_MINUTE_IN_ALL: blankable(z.coerce.number().int().min(1).max(1_000_000).default(6_000)),
      /** `on`: the node and the order book are the practice network of ours, on this machine, and it has test coins to give. */
      ONCHAIN_DESK_PRACTICE: blankable(z.enum(['on', 'off']).default('off')),
      ONCHAIN_DESK_STOP_AT: blankable(z.string().optional()),
    }),
  );

const LOCAL = ['127.0.0.1', 'localhost'];

/** Only CoW's order books for the test network, or one on this machine while we build and practise. */
export function orderBookUrl(text: string): string {
  const url = text.replace(/\/+$/, '');
  if (url === 'https://api.cow.fi/sepolia' || url === 'https://barn.api.cow.fi/sepolia') return url;
  if (LOCAL.includes(new URL(url).hostname) && !isProductionPosture()) return url;
  throw new Error("onchain_desk.order_book_refused: only CoW's Sepolia order book is allowed, or in development one on this machine");
}

export function readSettings() {
  const env = loadEnv(schema);
  const { ONCHAIN_DESK_FEE_BPS: bps, ONCHAIN_DESK_FEE_RECIPIENT: recipient, ONCHAIN_DESK_MAX_OFF_MARKET_BPS: maxOffMarketBps } = env;
  if (bps === undefined) throw new Error('onchain_desk.fee_unset: set ONCHAIN_DESK_FEE_BPS (0 for no fee)');
  const paid = bps === 0 || recipient === undefined ? null : lowerHex(recipient);
  if (bps > 0 && paid === null) throw new Error('onchain_desk.fee_unset: a fee needs ONCHAIN_DESK_FEE_RECIPIENT');
  // The app signs no other fee, so with one nobody could order anything.
  if (!knownFee({ bps, recipient: paid }))
    throw new Error('onchain_desk.fee_unknown: the app knows another fee or another recipient (NETWORK.fee in onchain-desk-contract)');
  const { IDENTITY_URL: url, INTERNAL_SERVICE_SECRET: secret } = env;
  if (url === undefined || secret === undefined)
    throw new Error(
      'onchain_desk.identity_unset: set IDENTITY_URL and INTERNAL_SERVICE_SECRET, or nobody could say whether an account is frozen',
    );
  const practice = env.ONCHAIN_DESK_PRACTICE === 'on';
  if (practice && isProductionPosture()) throw new Error('onchain_desk.practice_refused: practice is for development alone');
  if (practice && ![env.ONCHAIN_DESK_RPC_URL, env.ONCHAIN_DESK_ORDER_BOOK_URL].every((url) => LOCAL.includes(new URL(url).hostname)))
    throw new Error('onchain_desk.practice_refused: practice needs a node and an order book on this machine');
  if (maxOffMarketBps === undefined) throw new Error('onchain_desk.price_limit_unset: set ONCHAIN_DESK_MAX_OFF_MARKET_BPS');
  return {
    env,
    edge: edgeTrustFromEnv(env),
    identity: { url, secret, s2s: callerKey(env, 'svc-onchain-desk') },
    orderBookUrl: orderBookUrl(env.ONCHAIN_DESK_ORDER_BOOK_URL),
    oldRepeatOrders: (env.ONCHAIN_DESK_OLD_REPEAT_ORDERS ?? []).map(lowerHex),
    fee: { bps, recipient: paid, label: 'TEST' },
    maxOffMarketBps,
    practice,
  };
}
