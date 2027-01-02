import { numberToHex, type Hex, type PublicClient } from 'viem';
import { z } from 'zod';
import type { NativeMoveFact } from './address.js';
import { feePaid } from './fee-paid.js';

/** How long a look waits for a search that isn't finished. The search goes on, and a later look has its answer. */
const WAIT_MS = 2_000;
/** External: the free node answers ten calls in one request, and refused thirty. */
export const CALLS_PER_REQUEST = 10;
/** A wallet whose balance changed in more blocks than this isn't searched: each one costs about 25 calls to a public node. */
const CHANGES_MAX = 100;
const WALLETS_MAX = 2_000;
/** Read beside the head: a public node is many machines, and one may not have the newest block yet. */
const BEHIND = 40;
/** A block this far below the head stays. Above it the network may still put another one in its place. */
const STAYS = 1_000;
/** Above these, Arbitrum's own kinds of transaction pay their fee in another way. */
const ORDINARY_TYPES = new Set(['0x0', '0x1', '0x2', '0x3', '0x4']);

const quantity = z
  .string()
  .regex(/^0x[0-9a-f]+$/i)
  .transform(BigInt);
const blockSchema = z.object({
  hash: z.string(),
  timestamp: quantity,
  transactions: z.array(
    z.object({
      hash: z.string(),
      transactionIndex: quantity,
      type: z.string(),
      from: z.string(),
      to: z.string().nullable(),
      value: quantity,
    }),
  ),
});
const receiptSchema = z.object({
  status: quantity,
  contractAddress: z.string().nullable().optional(),
});

interface Place {
  readonly hash: string;
  readonly blockHeight: number;
  readonly blockHash: string;
  readonly index: number;
  readonly timestamp: number;
}
export interface CoinMove {
  readonly place: Place;
  readonly move: NativeMoveFact;
}
/** A transaction the wallet sent, also one that failed or moved no coin: it paid the network for each. `wei` null: how much isn't known. */
export interface CoinFee {
  readonly place: Place;
  readonly wei: bigint | null;
  readonly failed: boolean;
}

export interface CoinMoves {
  readonly moves: readonly CoinMove[];
  readonly fees: readonly CoinFee[];
  /** Every move up to and with this block was looked for. */
  readonly to: number;
  /** False: the balance changed by more or less than the transactions say, so a contract moved some that isn't in `moves`. */
  readonly whole: boolean;
}

interface Search {
  /** Every move up to and with this block is in `moves`. */
  at: number;
  /** Which block that was. Another one in its place takes what was seen in the newest blocks with it. */
  atHash: string | null;
  moves: CoinMove[];
  fees: CoinFee[];
  whole: boolean;
  /** Set once a search got as far as the head it was asked for. */
  known: boolean;
  tooMany: boolean;
  /** What was read since `at`, so that a search that was cut off goes on where it was. */
  seen: Map<string, bigint>;
  running: Promise<void> | null;
}

/** How many transactions the wallet had sent after a block, and what it held then. */
type Figure = 'sent' | 'balance';
type Span = readonly [from: number, to: number];

const hexOf = (value: string): Hex => `0x${value.slice(2)}`;
const isCode = (code: unknown) => typeof code === 'string' && code !== '0x';

/**
 * What one wallet moved of the network's own coin. A plain send leaves no log, so no node lists them. But an account without code
 * loses its coin only by sending a transaction, which its count shows. So the count gives every block where it sent, and between two
 * of those the balance can only grow: where it is the same at both ends nothing arrived, and halving the rest finds each arrival.
 */
export class WalletCoinReader {
  readonly #client: PublicClient;
  readonly #chainId: number;
  readonly #startHeight: number;
  readonly #failed: (err: unknown) => void;
  readonly #searches = new Map<string, Search>();
  #checked: Promise<void> | null = null;

  /** `client` has to answer for old blocks, and to send the calls made together as one request. */
  constructor({
    client,
    chainId,
    startHeight,
    failed,
  }: {
    client: PublicClient;
    chainId: number;
    startHeight: number;
    failed: (err: unknown) => void;
  }) {
    this.#client = client;
    this.#chainId = chainId;
    this.#startHeight = startHeight;
    this.#failed = failed;
  }

  /** Null while not every move since the first block is known: then the coin's lines may not be shown as a list. */
  async read(address: string, head: number): Promise<CoinMoves | null> {
    const search = this.#searches.get(address) ?? this.#begin(address);
    // A failed step leaves the search where it was, and the next look goes on from there.
    search.running ??= this.#advance(address, search, head)
      .catch(this.#failed)
      .finally(() => (search.running = null));
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, WAIT_MS)));
    await Promise.race([search.running, waited]);
    clearTimeout(timer);
    if (!search.known || search.tooMany) return null;
    return { moves: [...search.moves], fees: [...search.fees], to: search.at, whole: search.whole };
  }

  #begin(address: string): Search {
    const at = Math.max(this.#startHeight - 1, 0);
    const search: Search = {
      at,
      atHash: null,
      moves: [],
      fees: [],
      whole: true,
      known: false,
      tooMany: false,
      seen: new Map(),
      running: null,
    };
    this.#searches.set(address, search);
    for (const oldest of this.#searches.keys()) {
      if (this.#searches.size <= WALLETS_MAX) break;
      this.#searches.delete(oldest);
    }
    return search;
  }

  async #advance(address: string, search: Search, head: number): Promise<void> {
    if (search.tooMany) return;
    this.#checked ??= this.#checkChain().catch((err: unknown) => {
      this.#checked = null;
      throw err;
    });
    await this.#checked;
    const read = (figure: Figure, height: number) => this.#figure(address, { seen: search.seen, figure, height });
    if (head <= search.at) return;
    if (search.atHash !== null && (await this.#hashOf(search.at)) !== search.atHash) this.#forgetNewest(search);
    const from = search.at;
    const [newest, older, code] = await Promise.all([
      read('sent', head).then(
        () => head,
        () => null,
      ),
      read('sent', Math.max(head - BEHIND, from)).then(() => Math.max(head - BEHIND, from)),
      search.known ? null : this.#code(address, from),
    ]);
    const to = newest ?? older;
    // Before its figures: if another block takes its place in between, the next look sees that it isn't this one.
    const toHash = await this.#hashOf(to);
    if ((await read('sent', to)) - (await read('sent', from)) > CHANGES_MAX) return void (search.tooMany = true);
    const sent = await this.#changes(read, 'sent', [[from, to]]);
    if (!sent) return void (search.tooMany = true);
    const quiet = [from, ...sent].map((start, i): Span => [start, sent[i] === undefined ? to : sent[i] - 1]);
    const grown = await this.#changes(read, 'balance', quiet);
    if (!grown || sent.length + grown.length > CHANGES_MAX) return void (search.tooMany = true);
    const heights = [...sent, ...grown].sort((a, b) => a - b);
    const found = await Promise.all(
      heights.map(async (height) => {
        const change = (await read('balance', height)) - (await read('balance', height - 1));
        return this.#explain(address, { at: height, change, sent: sent.includes(height) });
      }),
    );
    search.moves.push(...found.flatMap(({ moves }) => moves));
    search.fees.push(...found.flatMap(({ fees }) => fees));
    search.whole &&= !isCode(code) && found.every(({ whole }) => whole);
    search.seen = new Map([...search.seen].filter(([key]) => key.endsWith(`:${to}`)));
    search.at = to;
    search.atHash = toHash;
    search.known = true;
  }

  /** The network put other blocks in place of the newest. They are searched again, and until then the coin has no list. */
  #forgetNewest(search: Search): void {
    const at = Math.max(Math.min(search.at, this.#startHeight - 1), search.at - STAYS, 0);
    search.moves = search.moves.filter(({ place }) => place.blockHeight <= at);
    search.fees = search.fees.filter(({ place }) => place.blockHeight <= at);
    search.seen.clear();
    search.at = at;
    search.atHash = null;
    search.known = false;
  }

  async #hashOf(height: number): Promise<string> {
    const answer = await this.#client.request({ method: 'eth_getBlockByNumber', params: [numberToHex(height), false] });
    return z.object({ hash: z.string() }).parse(answer).hash.toLowerCase();
  }

  /** The blocks in these stretches after which the figure isn't what it was a block earlier. Null: more than are searched. */
  async #changes(
    read: (figure: Figure, height: number) => Promise<bigint>,
    figure: Figure,
    spans: readonly Span[],
  ): Promise<number[] | null> {
    const found: number[] = [];
    for (let open = spans.filter(([from, to]) => to > from); open.length > 0;) {
      const room = Math.max(1, Math.floor(CALLS_PER_REQUEST / open.length));
      const cuts = open.map(([from, to]) => {
        const count = Math.min(room, to - from - 1);
        return [from, ...Array.from({ length: count }, (_, i) => from + Math.floor(((to - from) * (i + 1)) / (count + 1))), to];
      });
      const values = await Promise.all(
        cuts.map((heights) => Promise.all(heights.map(async (height) => ({ height, value: await read(figure, height) })))),
      );
      const pairs = values.flatMap((points) =>
        points.flatMap((point, i): Span[] => {
          const before = points[i - 1];
          return before === undefined || before.value === point.value ? [] : [[before.height, point.height]];
        }),
      );
      found.push(...pairs.filter(([from, to]) => to - from === 1).map(([, to]) => to));
      open = pairs.filter(([from, to]) => to - from > 1);
      if (found.length + open.length > CHANGES_MAX) return null;
    }
    return found.sort((a, b) => a - b);
  }

  /** The moves in one block, and whether they add up to what the balance did there. */
  async #explain(
    address: string,
    { at, change, sent }: { at: number; change: bigint; sent: boolean },
  ): Promise<{ moves: CoinMove[]; fees: CoinFee[]; whole: boolean }> {
    const [answer, code] = await Promise.all([
      this.#client.request({ method: 'eth_getBlockByNumber', params: [numberToHex(at), true] }),
      sent ? this.#code(address, at) : null,
    ]);
    const block = blockSchema.parse(answer);
    const own = block.transactions.filter((tx) => [tx.from.toLowerCase(), tx.to?.toLowerCase()].includes(address));
    const receipts = await Promise.all(
      own.map((tx) => this.#client.request({ method: 'eth_getTransactionReceipt', params: [hexOf(tx.hash)] })),
    );
    let left = change;
    let whole = !isCode(code);
    const moves: CoinMove[] = [];
    const fees: CoinFee[] = [];
    own.forEach((tx, i) => {
      const receipt = receiptSchema.parse(receipts[i]);
      const from = tx.from.toLowerCase();
      const to = (tx.to ?? receipt.contractAddress)?.toLowerCase();
      const place: Place = {
        hash: tx.hash.toLowerCase(),
        blockHeight: at,
        blockHash: block.hash.toLowerCase(),
        index: Number(tx.transactionIndex),
        timestamp: Number(block.timestamp),
      };
      if (from === address) {
        const wei = ORDINARY_TYPES.has(tx.type) ? feePaid(receipts[i]) : null;
        fees.push({ place, wei, failed: receipt.status !== 1n });
        left += wei ?? 0n;
        whole &&= wei !== null;
      }
      if (receipt.status !== 1n || tx.value === 0n || !to) return;
      if (from === address) left += tx.value;
      if (to === address) left -= tx.value;
      moves.push({ place, move: { from, to, amount: tx.value } });
    });
    return { moves, fees, whole: whole && left === 0n };
  }

  async #figure(address: string, { seen, figure, height }: { seen: Map<string, bigint>; figure: Figure; height: number }): Promise<bigint> {
    const key = `${figure}:${height}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const params: [Hex, Hex] = [hexOf(address), numberToHex(height)];
    const answer =
      figure === 'sent'
        ? await this.#client.request({ method: 'eth_getTransactionCount', params })
        : await this.#client.request({ method: 'eth_getBalance', params });
    const value = quantity.parse(answer);
    seen.set(key, value);
    return value;
  }

  #code(address: string, height: number): Promise<unknown> {
    return this.#client.request({ method: 'eth_getCode', params: [hexOf(address), numberToHex(height)] });
  }

  async #checkChain(): Promise<void> {
    const observed = Number(await this.#client.request({ method: 'eth_chainId' }));
    if (observed !== this.#chainId) throw new Error(`the node for old balances is on chain ${observed}, not ${this.#chainId}`);
  }
}
