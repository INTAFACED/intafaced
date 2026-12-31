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
/** How far below what was taken back is looked, and how long a block that is just being made gets. */
const [MORE, MAKING_MS] = [12, 50];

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

/** Whether one of the newest blocks doesn't have the one before it where every node would look for it. */
async function isBroken(url: string, depth: number): Promise<boolean> {
  const [top] = (await ask(url, [['eth_getBlockByNumber', 'latest', false]])) as [Block];
  for (let at = top; heightOf(at) > 0 && heightOf(top) - heightOf(at) < depth + MORE;) {
    const [before, there] = (await ask(url, [
      ['eth_getBlockByHash', at.parentHash, false],
      ['eth_getBlockByNumber', `0x${(heightOf(at) - 1).toString(16)}`, false],
    ])) as [Block | null, Block | null];
    if (before === null || there?.hash !== before.hash) return true;
    at = before;
  }
  return false;
}

/**
 * The practice network at `url` takes back its newest blocks, and forgets everything that was in them.
 *
 * It makes no block by itself meanwhile. A payment that comes in at that very moment would otherwise end up on top of a block that Anvil has just thrown
 * away. No real network has a block without the one before it, and nobody who follows blocks can ever get across such a gap. It goes in right after.
 */
export async function takeBack(url: string, depth: number): Promise<void> {
  const [byItself] = (await ask(url, [['anvil_getAutomine']])) as [boolean];
  if (byItself) {
    await ask(url, [['evm_setAutomine', false]]);
    await new Promise((made) => setTimeout(made, MAKING_MS));
  }
  try {
    await ask(url, [['anvil_reorg', depth, []], ['anvil_dropAllTransactions']]);
  } finally {
    if (byItself) await ask(url, [['evm_setAutomine', true]]);
  }
  if (await isBroken(url, depth)) throw new Error('the practice network has a block without the one before it');
  if (!byItself) return;
  const [waits] = (await ask(url, [['txpool_status']])) as [{ readonly pending: string }];
  if (Number(waits.pending) > 0) await ask(url, [['evm_mine']]);
}
