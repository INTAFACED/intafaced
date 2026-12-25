import { createPublicClient, http, numberToHex, type Hex, type PublicClient } from 'viem';
import { z } from 'zod';
import { ChainUnavailableError, classifyChainError, rpcUrlForShow } from '../chain/evm/availability.js';
import { TokenMetaReader } from '../chain/evm/token-meta.js';
import { ERC20_TRANSFER_TOPIC, transferOf, type AddressTransferFact, type NativeMoveFact, type TokenFact } from './address.js';
import type { ExplorerTxCursor } from './tx.js';
import { CALLS_PER_REQUEST, WalletCoinReader, type CoinFee } from './wallet-coin.js';

const REQUEST_TIMEOUT_MS = 8_000;
const FRESH_MS = 10_000;
const TRIES = 3;
const ANSWERS_MAX = 2_000;
const LOGS_KEPT_MAX = 100_000;
/** Blocks this close to the head are read again each time: a public node is many machines, and one may be behind another. */
const SETTLED_BLOCKS = 1_000;
/** External: Arbitrum's public node answers 100,000 blocks when a read names several contracts, and 10 million when it names one. */
const SEVERAL_COINS_BLOCKS = 100_000;

const heightSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const networkSchema = z.strictObject({
  chainId: z.number().int().positive(),
  rpcUrl: z.url({ protocol: /^https?$/ }),
  startHeight: heightSchema,
  /** External: how many blocks the node answers in one `eth_getLogs` that names one contract. */
  logRange: heightSchema.min(1),
  /** How many reads a second the node may be asked. A public one refuses with 429 above its own limit, which it doesn't publish. */
  readsPerSecond: z.number().positive().max(1_000),
  /** `symbol` is the coin's name in the app: a test network's contract may call itself something else. */
  tokens: z
    .array(z.strictObject({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), symbol: z.string().min(1).max(32) }))
    .min(1)
    .max(16),
  /** The network's own coin, and a node that still knows every wallet's balance at each block since `startHeight`. */
  coin: z
    .strictObject({
      symbol: z.string().min(1).max(32),
      rpcUrl: z.url({ protocol: /^https?$/ }),
      readsPerSecond: z.number().positive().max(1_000),
    })
    .optional(),
});

/** A network that isn't followed block by block: its node is asked what one wallet sent and received, in the coins named here. */
export type WalletNetwork = z.infer<typeof networkSchema>;

export function parseWalletNetworks(raw: string | undefined, followedChainId: number): WalletNetwork[] {
  const text = raw?.trim() ?? '';
  if (text === '') return [];
  const invalid = (detail: string) => new Error(`indexer.wallet_networks_invalid: INDEXER_WALLET_NETWORKS ${detail}. See the README.`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalid('is not JSON');
  }
  const parsed = z.array(networkSchema).max(8).safeParse(json);
  if (!parsed.success)
    throw invalid(`is not a usable list (${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.code}`).join(', ')})`);
  const ids = [followedChainId, ...parsed.data.map((network) => network.chainId)];
  if (new Set(ids).size !== ids.length) throw invalid('names a chain twice, or the followed one');
  return parsed.data;
}

interface TxPlace {
  readonly hash: string;
  readonly blockHeight: number;
  readonly blockHash: string;
  readonly index: number;
  readonly timestamp: number;
}

export interface WalletTx extends TxPlace {
  readonly transfers: readonly AddressTransferFact[];
  readonly native: readonly NativeMoveFact[];
  readonly status: 'success' | 'failed';
  /** What the wallet paid the network for it, in wei: nothing where somebody else sent it. Left out: not known. */
  readonly fee?: string;
}

interface WalletLog {
  readonly place: TxPlace;
  readonly logIndex: number;
  readonly transfer: AddressTransferFact;
}

interface Facts {
  readonly tokens: ReadonlyMap<Hex, TokenFact>;
  readonly since: number;
}

export interface WalletPage {
  readonly rows: readonly WalletTx[];
  readonly nextCursor: ExplorerTxCursor | null;
  readonly asOfHeight: number;
  /** False: the network's own coin wasn't looked for, or a contract moved some of it that isn't in `rows`. */
  readonly traced: boolean;
  readonly coverage: { readonly tokens: readonly string[]; readonly since: number };
}

export interface WalletPageQuery {
  readonly address: string;
  readonly cursor?: ExplorerTxCursor;
  readonly limit: number;
}

const rawLogSchema = z.object({
  address: z.string(),
  topics: z.array(z.string()),
  data: z.string(),
  transactionHash: z.string(),
  transactionIndex: z.string(),
  blockHash: z.string(),
  blockNumber: z.string(),
  blockTimestamp: z.string(),
  logIndex: z.string(),
  removed: z.boolean().optional(),
});

/** Spaces the requests to one node, and lets everybody wait when it answers 429. viem's own time limit still ends each request. */
function pacedFetch(readsPerSecond: number): typeof fetch {
  let next = 0;
  const turn = async () => {
    const at = Math.max(Date.now(), next);
    if (at - Date.now() > REQUEST_TIMEOUT_MS) throw new Error('too many reads wait for this node');
    next = at + 1_000 / readsPerSecond;
    await new Promise((resolve) => setTimeout(resolve, at - Date.now()));
  };
  return async (input, init) => {
    for (let attempt = 1; ; attempt++) {
      await turn();
      const answer = await fetch(input, init);
      if (answer.status !== 429 || attempt === TRIES) return answer;
      next = Math.max(next, Date.now() + attempt * 1_000);
    }
  };
}

const hexOf = (address: string): Hex => `0x${address.slice(2).toLowerCase()}`;
const topicOf = (address: string): Hex => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;

export class WalletNetworkReader {
  readonly chainId: number;
  readonly #network: WalletNetwork;
  readonly #client: PublicClient;
  readonly #meta: TokenMetaReader;
  readonly #coin: WalletCoinReader | null;
  readonly #now: () => number;
  readonly #answers = new Map<string, { at: number; page: Promise<WalletPage> }>();
  /** What a wallet moved in one stretch of `logRange` blocks, up to and with block `to`. */
  readonly #kept = new Map<string, { to: number; logs: readonly WalletLog[] }>();
  #logsKept = 0;
  #facts: Promise<Facts> | null = null;

  constructor(network: WalletNetwork, now: () => number = Date.now, coinUnread: (reason: string) => void = () => undefined) {
    this.chainId = network.chainId;
    this.#network = network;
    this.#now = now;
    const fetchFn = pacedFetch(network.readsPerSecond);
    this.#client = createPublicClient({ transport: http(network.rpcUrl, { timeout: REQUEST_TIMEOUT_MS, retryCount: 0, fetchFn }) });
    this.#meta = new TokenMetaReader(this.#client, network.rpcUrl);
    this.#coin = network.coin ? this.#coinReader(network.coin, coinUnread) : null;
  }

  #coinReader({ rpcUrl, readsPerSecond }: NonNullable<WalletNetwork['coin']>, unread: (reason: string) => void): WalletCoinReader {
    const batch = { batchSize: CALLS_PER_REQUEST, wait: 0 };
    const fetchFn = pacedFetch(readsPerSecond);
    return new WalletCoinReader({
      client: createPublicClient({ transport: http(rpcUrl, { timeout: REQUEST_TIMEOUT_MS, retryCount: 0, fetchFn, batch }) }),
      chainId: this.chainId,
      startHeight: this.#network.startHeight,
      failed: (err) => unread(classifyChainError(err, 'old balances', rpcUrl).message),
    });
  }

  /** One answer, a failed one too, serves everybody who asks for the same page within `FRESH_MS`. */
  page(q: WalletPageQuery): Promise<WalletPage> {
    const query = { ...q, address: q.address.toLowerCase() };
    const key = [query.address, query.limit, query.cursor?.height, query.cursor?.index].join(':');
    const known = this.#answers.get(key);
    if (known && this.#now() - known.at < FRESH_MS) return known.page;
    const page = this.#read(query);
    this.#answers.delete(key);
    this.#answers.set(key, { at: this.#now(), page });
    for (const oldest of this.#answers.keys()) {
      if (this.#answers.size <= ANSWERS_MAX) break;
      this.#answers.delete(oldest);
    }
    return page;
  }

  async #read({ address, cursor, limit }: WalletPageQuery): Promise<WalletPage> {
    const { startHeight, logRange } = this.#network;
    const head = Number(await this.#ask('head', () => this.#client.request({ method: 'eth_blockNumber' })));
    if (!Number.isSafeInteger(head) || head < startHeight) throw this.#malformed(`head ${head} is below the first block to read`);
    const [facts, coin] = await Promise.all([this.#known(head), this.#coin?.read(address, head) ?? null]);
    const before = ({ place }: { place: TxPlace }) =>
      !cursor || place.blockHeight < cursor.height || (place.blockHeight === cursor.height && place.index < cursor.index);
    const byTx = new Map<string, { place: TxPlace; logs: WalletLog[]; native: NativeMoveFact[]; sent?: CoinFee }>();
    const txAt = (place: TxPlace) => {
      const tx = byTx.get(place.hash) ?? { place, logs: [], native: [] };
      byTx.set(place.hash, tx);
      return tx;
    };
    const moves = coin?.moves.filter(before) ?? [];
    const fees = coin?.fees.filter(before) ?? [];
    const newest = Math.floor(Math.min(head, cursor?.height ?? head) / logRange);
    for (let stretch = newest; stretch >= Math.floor(startHeight / logRange) && byTx.size <= limit; stretch--) {
      for (const log of (await this.#stretch(address, stretch, { head, facts })).filter(before)) txAt(log.place).logs.push(log);
      for (const { place, move } of moves) if (Math.floor(place.blockHeight / logRange) === stretch) txAt(place).native.push(move);
      for (const sent of fees) if (Math.floor(sent.place.blockHeight / logRange) === stretch) txAt(sent.place).sent = sent;
    }
    const all = [...byTx.values()].sort((a, b) => b.place.blockHeight - a.place.blockHeight || b.place.index - a.place.index);
    const paid = (place: TxPlace, sent: CoinFee | undefined): bigint | null =>
      sent ? sent.wei : coin && place.blockHeight <= coin.to ? 0n : null;
    const rows = all.slice(0, limit).map(({ place, logs, native, sent }): WalletTx => {
      const fee = paid(place, sent);
      return {
        ...place,
        transfers: logs.sort((a, b) => a.logIndex - b.logIndex).map(({ transfer }) => transfer),
        native,
        status: sent?.failed ? 'failed' : 'success',
        ...(fee === null ? {} : { fee: fee.toString() }),
      };
    });
    const last = rows.at(-1);
    return {
      rows,
      nextCursor: all.length > limit && last ? { height: last.blockHeight, index: last.index, hash: last.hash } : null,
      asOfHeight: Math.min(head, coin?.to ?? head),
      traced: coin?.whole ?? false,
      coverage: {
        tokens: [
          ...new Set([
            ...(coin && this.#network.coin ? [this.#network.coin.symbol] : []),
            ...this.#network.tokens.map((token) => token.symbol),
          ]),
        ],
        since: facts.since,
      },
    };
  }

  async #stretch(address: string, stretch: number, { head, facts }: { head: number; facts: Facts }): Promise<readonly WalletLog[]> {
    const { startHeight, logRange } = this.#network;
    const key = `${address}:${stretch}`;
    const last = Math.min((stretch + 1) * logRange - 1, head);
    const kept = this.#kept.get(key) ?? { to: Math.max(stretch * logRange, startHeight) - 1, logs: [] };
    if (kept.to >= last) return kept.logs;
    const logs = [...kept.logs, ...(await this.#logs(address, { from: kept.to + 1, to: last }, facts))];
    const to = Math.max(kept.to, Math.min(last, head - SETTLED_BLOCKS));
    this.#keep(key, { to, logs: logs.filter(({ place }) => place.blockHeight <= to) });
    return logs;
  }

  #keep(key: string, entry: { to: number; logs: readonly WalletLog[] }): void {
    const drop = (old: string) => {
      this.#logsKept -= this.#kept.get(old)?.logs.length ?? 0;
      this.#kept.delete(old);
    };
    drop(key);
    this.#kept.set(key, entry);
    this.#logsKept += entry.logs.length;
    for (const oldest of this.#kept.keys()) {
      if (this.#logsKept <= LOGS_KEPT_MAX && this.#kept.size <= ANSWERS_MAX * 4) break;
      drop(oldest);
    }
  }

  async #logs(address: string, { from, to }: { from: number; to: number }, { tokens }: Facts): Promise<WalletLog[]> {
    const own = topicOf(address);
    const coins = [...tokens.keys()];
    const sides: Array<Array<Hex | null>> = [
      [ERC20_TRANSFER_TOPIC, own],
      [ERC20_TRANSFER_TOPIC, null, own],
    ];
    const answers = await Promise.all(
      (to - from < SEVERAL_COINS_BLOCKS ? [coins] : coins).flatMap((asked) =>
        sides.map((topics) =>
          this.#ask('transfers', () =>
            this.#client.request({
              method: 'eth_getLogs',
              params: [{ address: asked, topics, fromBlock: numberToHex(from), toBlock: numberToHex(to) }],
            }),
          ),
        ),
      ),
    );
    // A transfer to oneself is in both answers.
    const found = new Map<string, WalletLog>();
    for (const raw of answers.flatMap((answer) => this.#parsed(z.array(rawLogSchema), answer))) {
      const logIndex = Number(raw.logIndex);
      const moved = transferOf({ ...raw, logIndex });
      const token = moved && tokens.get(hexOf(moved.token));
      const [blockHeight, index, timestamp] = [Number(raw.blockNumber), Number(raw.transactionIndex), Number(raw.blockTimestamp)];
      const numbers = [logIndex, blockHeight, index, timestamp].every((n) => Number.isSafeInteger(n) && n >= 0);
      if (!token || !numbers || raw.removed || blockHeight < from || blockHeight > to || ![moved.from, moved.to].includes(address))
        throw this.#malformed('a log that was not asked for');
      const hash = raw.transactionHash.toLowerCase();
      found.set(`${hash}:${logIndex}`, {
        place: { hash, blockHeight, blockHash: raw.blockHash.toLowerCase(), index, timestamp },
        logIndex,
        transfer: { token, from: moved.from, to: moved.to, amount: moved.amount },
      });
    }
    return [...found.values()];
  }

  /** What never changes on this network: that it is the right one, each coin's decimals, and when the first block to read was made. */
  #known(head: number): Promise<Facts> {
    this.#facts ??= this.#readFacts(head).catch((err: unknown) => {
      this.#facts = null;
      throw err;
    });
    return this.#facts;
  }

  async #readFacts(head: number): Promise<Facts> {
    const observed = Number(await this.#ask('chain id', () => this.#client.request({ method: 'eth_chainId' })));
    if (observed !== this.chainId) {
      throw new ChainUnavailableError('indexer.chain_id_mismatch', `The node for chain ${this.chainId} is on chain ${observed}.`);
    }
    const start = numberToHex(this.#network.startHeight);
    const first = await this.#ask('first block', () => this.#client.request({ method: 'eth_getBlockByNumber', params: [start, false] }));
    const since = Number(this.#parsed(z.object({ timestamp: z.string() }), first).timestamp);
    if (!Number.isSafeInteger(since)) throw this.#malformed('a first block without a time');
    const tokens = new Map<Hex, TokenFact>();
    for (const { address, symbol } of this.#network.tokens) {
      const [token] = await this.#meta.read([address], head);
      if (!token || token.decimals === null) throw this.#malformed(`no decimals for ${address}`);
      tokens.set(hexOf(address), { ...token, symbol });
    }
    return { since, tokens };
  }

  #parsed<T>(schema: z.ZodType<T>, answer: unknown): T {
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw this.#malformed('an answer of another shape');
    return parsed.data;
  }

  #malformed(what: string): ChainUnavailableError {
    return new ChainUnavailableError('indexer.malformed_block', `The node at ${rpcUrlForShow(this.#network.rpcUrl)} gave ${what}.`);
  }

  async #ask<T>(what: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (err) {
      throw classifyChainError(err, what, this.#network.rpcUrl);
    }
  }
}
