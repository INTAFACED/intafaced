interface Block {
  readonly hash: string;
  readonly parentHash: string;
}
/** How far below what was taken back is looked, and how long a block that is just being made gets. */
const [MORE, MAKING_MS] = [12, 50];

const hexOf = (height: number): string => `0x${height.toString(16)}`;

async function post<Answer>(url: string, body: unknown): Promise<Answer> {
  const answer = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return JSON.parse(await answer.text());
}
const asks = (id: number, method: string, params: readonly unknown[]) => ({ jsonrpc: '2.0', id, method, params });

async function ask<Answer = unknown>(url: string, method: string, ...params: readonly unknown[]): Promise<Answer> {
  const said = await post<{ readonly result: Answer; readonly error?: unknown }>(url, asks(1, method, params));
  if (said.error !== undefined) throw new Error(`${method}: ${JSON.stringify(said.error)}`);
  return said.result;
}

const heightOf = async (url: string): Promise<number> => Number(await ask<string>(url, 'eth_blockNumber'));

/** Whether one of the newest blocks doesn't stand on the one below it. All of them at once: whoever follows the network is already at work again. */
async function isBroken(url: string, depth: number): Promise<boolean> {
  const top = await heightOf(url);
  const heights = Array.from({ length: Math.min(depth + MORE, top + 1) }, (_, i) => top - i);
  const said = await post<{ readonly id: number; readonly result: Block | null }[]>(
    url,
    heights.map((height) => asks(height, 'eth_getBlockByNumber', [hexOf(height), false])),
  );
  const at = new Map(said.map(({ id, result }) => [id, result]));
  return heights.some((height) => at.has(height - 1) && at.get(height)?.parentHash !== at.get(height - 1)?.hash);
}

/**
 * The practice network at `url` takes back its newest blocks, and forgets everything that was in them.
 *
 * It makes no block by itself meanwhile. A payment that comes in at that very moment would otherwise end up on top of a block that Anvil has just thrown
 * away. No real network has a block without the one before it, and nobody who follows blocks can ever get across such a gap. It goes in right after.
 */
export async function takeBack(url: string, depth: number): Promise<void> {
  const asked = await heightOf(url);
  const byItself = await ask<boolean>(url, 'anvil_getAutomine');
  if (byItself) {
    await ask(url, 'evm_setAutomine', false);
    await new Promise((made) => setTimeout(made, MAKING_MS));
  }
  try {
    // What came on top since it was asked goes as well, or the lowest one would stay.
    await ask(url, 'anvil_reorg', depth + (await heightOf(url)) - asked, []);
    await ask(url, 'anvil_dropAllTransactions');
  } finally {
    if (byItself) await ask(url, 'evm_setAutomine', true);
  }
  if (await isBroken(url, depth)) throw new Error('the practice network has a block without the one before it');
  if (!byItself) return;
  const { pending } = await ask<{ readonly pending: string }>(url, 'txpool_status');
  if (Number(pending) > 0) await ask(url, 'evm_mine');
}
