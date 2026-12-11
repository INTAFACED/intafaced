import { z } from 'zod';
import { edgeEnvSchema, loadEnv, serviceEnvSchema } from '@intafaced/config';

const schema = serviceEnvSchema.merge(edgeEnvSchema).merge(
  z.object({
    SERVICE_NAME: z.string().default('svc-indexer'),
    HTTP_PORT: z.coerce.number().int().default(4013),

    INDEXER_CHAIN_ID: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        if (typeof value === 'string') {
          const n = Number(value.trim());
          return Number.isFinite(n) ? n : value;
        }
        return value;
      },
      z
        .number({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_CHAIN_ID is unset — will not echo Anvil 31337 as live'
              : 'INDEXER_CHAIN_ID must be a positive integer (blank/unset must not echo Anvil 31337 as live)',
        })
        .int()
        .positive(),
    ),

    /**
     * EVM JSON-RPC endpoint. No default.
     *
     * Compose used to interpolate `:-http://evm:8545` while this schema
     * defaulted empty (`NullChainSource`) — a blank host looked live.
     * Blank/unset refuse boot. Owner may set `http://evm:8545` (or any RPC)
     * explicitly. This mill does not invent an endpoint.
     */
    INDEXER_RPC_URL: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        return typeof value === 'string' ? value.trim() : value;
      },
      z
        .string({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_RPC_URL is unset — will not invent http://evm:8545 as live'
              : 'INDEXER_RPC_URL must be a non-empty RPC URL (blank/unset must not invent http://evm:8545 as live)',
        })
        .min(1),
    ),

    /**
     * The venue contract whose logs are this read model's only input.
     *
     * No default. Non-prod used to fall through to the disposable Anvil
     * fixture `0x0116686E2291dbd5e317F47faDBFb43B599786Ef` — fixture CLOB
     * dressed as venue. Blank/unset refuse boot. Owner may set that address
     * (or any 20-byte hex) explicitly. `EvmChainSource` still refuses an
     * operator-set zero address (`indexer.venue_unset`) because eth_getLogs
     * against `0x0` returns `[]` forever.
     */
    INDEXER_VENUE_ADDRESS: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        return typeof value === 'string' ? value.trim() : value;
      },
      z
        .string({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_VENUE_ADDRESS is unset — will not publish fixture CLOB 0x0116686E2291dbd5e317F47faDBFb43B599786Ef as venue'
              : 'INDEXER_VENUE_ADDRESS must be a 20-byte hex address (blank/unset must not invent fixture CLOB as venue)',
        })
        .regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address'),
    ),

    INDEXER_START_HEIGHT: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        if (typeof value === 'string') {
          const n = Number(value.trim());
          return Number.isFinite(n) ? n : value;
        }
        return value;
      },
      z
        .number({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_START_HEIGHT is unset — will not publish genesis-0 as the venue deployment block'
              : 'INDEXER_START_HEIGHT must be an integer ≥ 0 (blank/unset must not publish genesis-0 as the venue deployment block)',
        })
        .int()
        .min(0),
    ),

    INDEXER_FINALITY_DEPTH: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        if (typeof value === 'string') {
          const n = Number(value.trim());
          return Number.isFinite(n) ? n : value;
        }
        return value;
      },
      z
        .number({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_FINALITY_DEPTH is unset — will not publish prune bound 64 as live'
              : 'INDEXER_FINALITY_DEPTH must be an integer 1–10000 (blank/unset must not publish prune bound 64 as live)',
        })
        .int()
        .min(1)
        .max(10_000),
    ),

    INDEXER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(600_000).default(2_000),

    /**
     * D-explorer-01: owner-published explorer list window (1..200). Raw here on
     * purpose: blank/unset does NOT refuse boot; `indexer.explorer.blocks.list`
     * refuses `indexer.explorer_list_limit_unset` (same pattern as trpc-windows).
     * No default — never an invented page size.
     */
    INDEXER_EXPLORER_LIST_LIMIT: z.string().optional(),

    /**
     * D-explorer-02: seconds a mempool hash may stay unseen before it is dropped.
     * NO DEFAULT. Blank / unset does not refuse boot. A hash we already saw
     * pending, which the node no longer has, refuses indexer.tx_drop_window_unset
     * rather than inventing a window. Never invent a duration.
     */
    INDEXER_TX_DROP_WINDOW_SECONDS: z.string().optional(),

    INDEXER_SEARCH_NETWORKS: z.string().optional(),

    /**
     * D-explorer-05: the pool factory whose pools the explorer lists (a 20-byte hex address). Any contract can emit
     * a pool's events, so only this factory's PoolCreated logs make a pool. NO DEFAULT: blank or unset does not refuse
     * boot; every pools read refuses indexer.pool_factory_unset. A malformed value refuses to start (`index.ts`).
     */
    INDEXER_POOL_FACTORY_ADDRESS: z.string().optional(),

    INDEXER_BATCH_SIZE: z.preprocess(
      (value) => {
        if (value === undefined || value === null) return undefined;
        if (typeof value === 'string' && value.trim() === '') return undefined;
        if (typeof value === 'string') {
          const n = Number(value.trim());
          return Number.isFinite(n) ? n : value;
        }
        return value;
      },
      z
        .number({
          error: (issue) =>
            issue.input === undefined
              ? 'INDEXER_BATCH_SIZE is unset — will not publish blocks-per-pass 200 as live'
              : 'INDEXER_BATCH_SIZE must be an integer 1–10000 (blank/unset must not publish blocks-per-pass 200 as live)',
        })
        .int()
        .min(1)
        .max(10_000),
    ),

    INDEXER_INGEST_ENABLED: z
      .union([z.boolean(), z.string()])
      .default(true)
      .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),
  }),
);

export { schema };
export const env = loadEnv(schema);
export type Env = typeof env;
