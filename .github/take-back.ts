interface Block {
  readonly number: `0x${string}`;
  readonly hash: string;
  readonly parentHash: string;
}
interface Answer {
  readonly id: number;
  readonly result?: unknown;
  readonly error?: unknown;
}
const TRIES = 20,
  /** So many blocks more than were asked for can stand on a lost one: those that came in while it happened. */
  MORE = 12;

/** Several questions at once, answered in the order they were asked. */
async function ask(url: string, all: readonly (readonly [method: string, ...params: unknown[]])[]): Promise<unknown[]> {
  const answer = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(all.map(([method, ...params], id) => ({ jsonrpc: '2.0', id, method, params }))),
  });
  const said = (await answer.json()) as Answer[];
  const refused = said.find((one) => one.error !== undefined);
  if (refused !== undefined) throw new Error(JSON.stringify(refused.error));
  return [...said].sort((a, b) => a.id - b.id).map((one) => one.result);
}
const heightOf = ({ number }: Block): number => Number(number);

/** How many blocks have to go so that each one left has the one before it, where every node would look for it. */
async function broken(url: string, depth: number): Promise<number> {
  const [top] = (await ask(url, [['eth_getBlockByNumber', 'latest', false]])) as [Block];
  for (let at = top; heightOf(at) > 0 && heightOf(top) - heightOf(at) < depth + MORE;) {
    const [before, there] = (await ask(url, [
      ['eth_getBlockByHash', at.parentHash, false],
      ['eth_getBlockByNumber', `0x${(heightOf(at) - 1).toString(16)}`, false],
    ])) as [Block | null, Block | null];
    if (before === null || there?.hash !== before.hash) return heightOf(top) - heightOf(at) + 1;
    at = before;
  }
  return 0;
}

/**
 * The practice network at `url` takes back its newest blocks, and forgets everything that was in them.
 *
 * What is sent in that very moment can end up in a block on top of one that Anvil has just thrown away. No real network has a block without the one before
 * it, and nobody who follows blocks can ever get across such a gap. So those go as well. Anvil can also trip over it and refuse, and then it is asked again.
 */
export async function takeBack(url: string, depth: number): Promise<void> {
  const [top] = (await ask(url, [['eth_getBlockByNumber', 'latest', false]])) as [Block];
  const at = `0x${(heightOf(top) - depth + 1).toString(16)}`;
  const [first] = (await ask(url, [['eth_getBlockByNumber', at, false]])) as [Block];
  let refused: unknown;
  for (let [left, tries] = [depth, 0]; left > 0;) {
    if (++tries > TRIES) throw new Error('the practice network has a block without the one before it', { cause: refused });
    refused = undefined;
    await ask(url, [['anvil_reorg', left, []], ['anvil_dropAllTransactions']]).catch((error: unknown) => {
      refused = error;
    });
    left = await broken(url, depth);
    if (left > 0 || refused === undefined) continue;
    // Refused, and all of it fits together. So either it has happened all the same, or the first one that had to go still stands.
    const [now, there] = (await ask(url, [
      ['eth_getBlockByNumber', 'latest', false],
      ['eth_getBlockByNumber', at, false],
    ])) as [Block, Block | null];
    if (there?.hash === first.hash) left = heightOf(now) - heightOf(first) + 1;
  }
}
