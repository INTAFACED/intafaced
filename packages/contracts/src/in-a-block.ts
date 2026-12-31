/**
 * Where one transaction stands in its network, for the page and for our service: there is one reading of it, and nobody else reads a receipt to tell a
 * person whether money moved. What was turned down counts as over only once no block can change it, because in another block the same one can go through.
 */
export type AskNetwork = (
  method: 'eth_getTransactionReceipt' | 'eth_getTransactionByHash' | 'eth_getBlockByNumber',
  params: unknown[],
) => Promise<unknown>;

export type Landed =
  | { readonly is: 'done'; readonly block: bigint | null }
  /** The network turned it down, too deep to be taken back. */
  | { readonly is: 'failed' }
  /** It can still go in. `nonce`: the number that it really has, where the network says so. `isDown`: it was turned down in a block that can be taken back. */
  | { readonly is: 'waiting'; readonly nonce: number | null; readonly isDown?: true }
  /** This network knows nothing of it right now. That doesn't say that it can't come. */
  | { readonly is: 'unseen' };

/** So many blocks lie on one that isn't replaced any more. */
export const DEEP = 3n;

type Fields = Readonly<Record<string, unknown>>;
export const quantityOf = (value: unknown): bigint | null =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value) : null;
const isFields = (answer: unknown): answer is Fields => typeof answer === 'object' && answer !== null;
const fields = (answer: unknown): Fields | null => (isFields(answer) ? answer : null);
/** Null: the network says that it has nothing. Undefined: nobody answered, or with something that is no answer. */
export const itself = (answer: unknown, hash: string, name: string): Fields | null | undefined => {
  if (answer === null) return null;
  const all = fields(answer);
  const said = all?.[name];
  return all && typeof said === 'string' && said.toLowerCase() === hash.toLowerCase() ? all : undefined;
};

export interface Block {
  readonly height: bigint;
  readonly hash: string;
  readonly parentHash: string;
  readonly transactions: readonly unknown[];
}
/** Null: nobody said. `whole`: with everything that is in it. */
export async function blockAt(ask: AskNetwork, height: bigint | 'latest', whole = false): Promise<Block | null> {
  const said = fields(await ask('eth_getBlockByNumber', [height === 'latest' ? height : `0x${height.toString(16)}`, whole]));
  const at = quantityOf(said?.number) ?? (height === 'latest' ? null : height);
  if (!said || at === null || typeof said.hash !== 'string' || typeof said.parentHash !== 'string') return null;
  if (height !== 'latest' && at !== height) return null;
  return {
    height: at,
    hash: said.hash,
    parentHash: said.parentHash,
    transactions: Array.isArray(said.transactions) ? said.transactions : [],
  };
}

/**
 * Whether so many blocks lie on that one. Each names the one under it, and the top one is asked for last: a hash stands for everything below it, so where the
 * top one stands, all of them do. Read one by one, blocks could be replaced in between.
 */
export async function isUnder(ask: AskNetwork, height: bigint, hash: unknown): Promise<boolean> {
  const between = await Promise.all(Array.from({ length: Number(DEEP) - 1 }, (_, n) => blockAt(ask, height + BigInt(n) + 1n)));
  let below = hash;
  for (const one of [...between, await blockAt(ask, height + DEEP)]) {
    if (typeof below !== 'string' || !one || one.parentHash !== below) return false;
    below = one.hash;
  }
  return true;
}

/** Null: nobody could say. */
export async function landed(ask: AskNetwork, hash: string): Promise<Landed | null> {
  const receipt = itself(await ask('eth_getTransactionReceipt', [hash]), hash, 'transactionHash');
  if (receipt === undefined) return null;
  const height = quantityOf(receipt?.blockNumber);
  if (receipt?.status === '0x1') return { is: 'done', block: height };
  if (receipt) {
    if (receipt.status !== '0x0') return null;
    return height !== null && (await isUnder(ask, height, receipt.blockHash))
      ? { is: 'failed' }
      : { is: 'waiting', nonce: null, isDown: true };
  }
  const known = itself(await ask('eth_getTransactionByHash', [hash]), hash, 'hash');
  if (known === undefined) return null;
  const nonce = quantityOf(known?.nonce);
  return known ? { is: 'waiting', nonce: nonce === null ? null : Number(nonce) } : { is: 'unseen' };
}
