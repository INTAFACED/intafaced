import { TRPCError } from '@intafaced/contracts/trpc';
import { mountRecords, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { INDEXER_PROCEDURES, INDEXER_REFUSAL_CODES } from '@intafaced/contracts/indexer-procedures';
import { ChainDataError } from './chain/source.js';
import { ChainUnavailableError } from './chain/evm/availability.js';
import type { ProjectionStore } from './projection/store.js';
import type { Indexer } from './indexer.js';
import { clobFixtureRefusesLiveClaim, INDEXER_CLOB_FIXTURE_NOT_LIVE } from './clob-honesty.js';
import {
  chainSourceRefusesServing,
  haltServingReason,
  lastErrorRefusesServing,
  lastErrorServingReason,
  nullChainServingReason,
} from './serving.js';
import { userCopy } from './user-copy.js';
import { INDEXER_EXPLORER_LIST_LIMIT_UNSET, INDEXER_EXPLORER_UNWIRED, type ExplorerSource } from './explorer/blocks.js';
import {
  directionOf,
  listAddressTxPage,
  type AddressPageSource,
  type AddressTransferFact,
  type ExplorerAddressSource,
  type NativeMoveFact,
} from './explorer/address.js';
import { StateUnavailableError } from './chain/evm/address-state.js';
import type { WalletPage, WalletPageQuery } from './explorer/wallet-networks.js';

const COPY_TO_CODE = new Map(INDEXER_REFUSAL_CODES.map((code) => [userCopy(code), code] as const));
const indexerRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError)) return undefined;
  const code = COPY_TO_CODE.get(err.message);
  return code === undefined ? undefined : { code, error: err };
};

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof ChainDataError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: userCopy(err.code), cause: err });
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: userCopy('indexer.request_failed'), cause: err });
}

export interface IndexerRouterDeps {
  readonly store: ProjectionStore;
  readonly indexer: Indexer;
  readonly chainId: number;
  readonly chainSource: string;
  readonly venue?: string | null;
  readonly claimLiveClob?: boolean;
  readonly explorer?: ExplorerSource;
  readonly address?: ExplorerAddressSource;
  readonly addressPage?: AddressPageSource;
  readonly walletNetworks?: ReadonlyArray<{ readonly chainId: number; readonly page: (q: WalletPageQuery) => Promise<WalletPage> }>;
}

function assertServing(deps: IndexerRouterDeps): void {
  const halt = deps.indexer.halted;
  if (halt) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: haltServingReason(halt),
    });
  }
  const failure = deps.indexer.lastError;
  if (lastErrorRefusesServing(failure)) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: lastErrorServingReason(failure),
    });
  }
  if (chainSourceRefusesServing(deps.chainSource)) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: nullChainServingReason(),
    });
  }
  if (clobFixtureRefusesLiveClaim({ claimLiveClob: deps.claimLiveClob ?? false, venue: deps.venue })) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: userCopy(INDEXER_CLOB_FIXTURE_NOT_LIVE),
    });
  }
}

function nodeReadError(err: unknown): unknown {
  if (err instanceof StateUnavailableError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: userCopy(err.code), cause: err });
  }
  if (err instanceof ChainUnavailableError) {
    return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: userCopy(err.code), cause: err });
  }
  return err;
}

function explorerOrRefuse(deps: IndexerRouterDeps): ExplorerSource {
  assertServing(deps);
  if (!deps.explorer) {
    throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: userCopy(INDEXER_EXPLORER_UNWIRED) });
  }
  return deps.explorer;
}

function addressPageOrRefuse(deps: IndexerRouterDeps): { explorer: ExplorerSource; page: AddressPageSource } {
  const explorer = explorerOrRefuse(deps);
  if (!deps.addressPage) {
    throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: userCopy(INDEXER_EXPLORER_UNWIRED) });
  }
  return { explorer, page: deps.addressPage };
}

function ownerLimit(explorer: ExplorerSource): number {
  const owner = explorer.listLimit;
  if (!owner.ok) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: userCopy(INDEXER_EXPLORER_LIST_LIMIT_UNSET) });
  }
  return owner.limit;
}

function transferRow({ token, from, to, amount }: AddressTransferFact, address: string) {
  return {
    token: { address: token.address, symbol: token.symbol, decimals: token.decimals },
    from,
    to,
    amount: amount.toString(),
    direction: directionOf({ from, to }, address),
  };
}

function nativeRow({ from, to, amount }: NativeMoveFact, address: string) {
  return { from, to, amount: amount.toString(), direction: directionOf({ from, to }, address) };
}

export function createIndexerRouter(deps: IndexerRouterDeps) {
  const { store } = deps;

  return mountRecords(
    INDEXER_PROCEDURES,
    {
      'indexer.explorer.address.txs': async ({ input }) => {
        try {
          const network = deps.walletNetworks?.find((one) => one.chainId === input.chainId);
          // Another network is not refused because the followed one is behind or halted.
          const explorer = network ? deps.explorer : explorerOrRefuse(deps);
          if (!explorer || !deps.address) {
            throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: userCopy(INDEXER_EXPLORER_UNWIRED) });
          }
          const owner = ownerLimit(explorer);
          const limit = Math.min(input.limit ?? owner, owner) * (input.pages ?? 1);
          const pages = input.pages === undefined ? {} : { pages: input.pages };
          const address = input.address.toLowerCase();
          if (network) {
            const { rows, ...read } = await network.page({ address, limit, cursor: input.cursor }).catch((err: unknown) => {
              throw nodeReadError(err);
            });
            return {
              ...read,
              ...pages,
              coverage: { ...read.coverage, tokens: [...read.coverage.tokens] },
              rows: rows.map((row) => ({
                ...row,
                chainId: network.chainId,
                from: null,
                to: null,
                revertReason: null,
                transfers: row.transfers.map((transfer) => transferRow(transfer, address)),
                native: row.native.map((move) => nativeRow(move, address)),
              })),
              asOf: new Date().toISOString(),
            };
          }
          const ours = input.chainId === deps.chainId;
          // asked before the rows: what comes in while they are read can only make the list longer than is said here
          const behind = deps.indexer.behind;
          const head = ours ? await store.head() : null;
          const page = ours
            ? await listAddressTxPage(deps.address.txs, {
                address,
                limit,
                ...(input.cursor ? { cursor: { ...input.cursor, hash: input.cursor.hash.toLowerCase() } } : {}),
              })
            : { rows: [], nextCursor: null };
          const traced = ours && (await deps.address.traced());
          return {
            rows: page.rows.map((row) => ({
              chainId: deps.chainId,
              hash: row.hash,
              blockHeight: row.blockHeight,
              blockHash: row.blockHash,
              index: row.index,
              timestamp: row.timestamp,
              from: row.from,
              to: row.to,
              status: row.status,
              revertReason: row.revertReason,
              transfers: row.transfers.map((transfer) => transferRow(transfer, address)),
              native: row.native.map((move) => nativeRow(move, address)),
              // whoever sent it paid for it
              ...(row.from !== address ? { fee: '0' } : row.feeWei === null ? {} : { fee: row.feeWei.toString() }),
            })),
            nextCursor: page.nextCursor,
            ...pages,
            traced,
            asOf: new Date().toISOString(),
            asOfHeight: head?.height ?? null,
            ...(ours && behind ? { behindSince: head && Math.floor(head.blockTime.getTime() / 1000) } : {}),
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      },
      'indexer.explorer.address.summary': async ({ input }) => {
        try {
          const { page } = addressPageOrRefuse(deps);
          const head = input.chainId === deps.chainId ? await store.head() : null;
          if (!head) return { kind: null, balance: null, asOfHeight: null, asOf: new Date().toISOString() };
          const account = await page.state.account(input.address.toLowerCase(), head.height).catch((err: unknown) => {
            throw nodeReadError(err);
          });
          return {
            kind: account.isContract ? ('contract' as const) : ('account' as const),
            balance: account.balanceWei.toString(),
            asOfHeight: head.height,
            asOf: new Date().toISOString(),
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      },
    },
    indexerRefusal,
  );
}

export type IndexerRouter = ReturnType<typeof createIndexerRouter>;
