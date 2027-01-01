interface Block {
  readonly number: `0x${string}`;
  readonly hash: string;
  readonly parentHash: string;
}
/** How far below what was taken back is looked, and how long a block that is just being made gets. */
const [MORE, MAKING_MS] = [12, 50];

async function ask<Answer = unknown>(url: string, method: string, ...params: readonly unknown[]): Promise<Answer> {
  const answer = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const said: { readonly result: Answer; readonly error?: unknown } = JSON.parse(await answer.text());
  if (said.error !== undefined) throw new Error(`${method}: ${JSON.stringify(said.error)}`);
  return said.result;
}
const heightOf = ({ number }: Block): number => Number(number);

/** Whether one of the newest blocks doesn't have the one before it where every node would look for it. */
async function isBroken(url: string, depth: number): Promise<boolean> {
  const top = await ask<Block>(url, 'eth_getBlockByNumber', 'latest', false);
  for (let at = top; heightOf(at) > 0 && heightOf(top) - heightOf(at) < depth + MORE;) {
    const before = await ask<Block | null>(url, 'eth_getBlockByHash', at.parentHash, false);
    const there = await ask<Block | null>(url, 'eth_getBlockByNumber', `0x${(heightOf(at) - 1).toString(16)}`, false);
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
  const byItself = await ask<boolean>(url, 'anvil_getAutomine');
  if (byItself) {
    await ask(url, 'evm_setAutomine', false);
    await new Promise((made) => setTimeout(made, MAKING_MS));
  }
  try {
    await ask(url, 'anvil_reorg', depth, []);
    await ask(url, 'anvil_dropAllTransactions');
  } finally {
    if (byItself) await ask(url, 'evm_setAutomine', true);
  }
  if (await isBroken(url, depth)) throw new Error('the practice network has a block without the one before it');
  if (!byItself) return;
  const { pending } = await ask<{ readonly pending: string }>(url, 'txpool_status');
  if (Number(pending) > 0) await ask(url, 'evm_mine');
}
