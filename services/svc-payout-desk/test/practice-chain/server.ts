import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sleep } from '@intafaced/contracts/sleep';
import type { Address, Hex } from 'viem';
import { furnish, startAnvil, type LocalClient } from '../support/local-chain.js';

/**
 * The network on which people practise: Anvil with Circle's own USDC code and our real contract, on this machine only. tooling/beta/beta-rooms.mjs
 * runs it beside the service. It goes on over restarts from what it wrote down, says READY with the moment it first began, and ends as a whole:
 * the service then starts again on it.
 *
 *   PRACTICE_PORT          where it listens, on this machine only
 *   PRACTICE_KEEP          the file that holds it. Unreadable, it is set aside, and another network begins with another first moment
 *   PRACTICE_ANVIL_IMAGE   run Anvil from this Docker image. Blank: the program on this computer
 */
const port = Number(process.env.PRACTICE_PORT);
const file = process.env.PRACTICE_KEEP ?? '';
const image = process.env.PRACTICE_ANVIL_IMAGE ?? '';
if (!Number.isInteger(port) || port <= 0 || file === '') throw new Error('PRACTICE_PORT and PRACTICE_KEEP have to be set');

/** A block this often after something happened, for as long as it takes until all of it is final. */
const EVERY_MS = 2_000;
const FINAL_AFTER = 20;
const AWAKE_BLOCKS = FINAL_AFTER + 10;
/** And this often while nobody does anything: after two minutes without a block the service believes that its network stands still. */
const ASLEEP_MS = 60_000;

/** One of our own by name, so that one which a crash has left behind is found and never two write the same file. */
const container = `intafaced-practice-payouts-${port}`;
const clear = () => void (image !== '' && spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore', timeout: 30_000 }));
const command =
  image === ''
    ? undefined
    : [
        'docker',
        'run',
        '--rm',
        '--init',
        '--name',
        container,
        '--network',
        'host',
        '--memory',
        '1g',
        '--cpus',
        '1',
        '--entrypoint',
        'anvil',
        image,
      ];

interface Kept {
  /** When this network first began, in milliseconds. The service's tables carry it in their name. */
  readonly epoch: string;
  readonly contract: Address;
  readonly block: number;
  readonly state: Hex;
}
const isKept = (x: Partial<Kept> | null): x is Kept =>
  typeof x?.epoch === 'string' && typeof x.contract === 'string' && typeof x.block === 'number' && typeof x.state === 'string';

const begin = async () => {
  clear();
  // What it held is put back in one request, and that soon is larger than the 2 MB it takes by itself.
  return startAnvil({ port, finalAfter: FINAL_AFTER, more: ['--no-request-size-limit'], ...(command ? { command } : {}) });
};
let anvil = await begin();
/** What viem has no words for. */
const ask = <T>(client: LocalClient, method: string, params: readonly unknown[] = []): Promise<T> =>
  client.request({ method, params } as never) as Promise<T>;
const height = async () => Number(await ask<Hex>(anvil.client, 'eth_blockNumber'));

/** Ethereum keeps the marks of its other half here, two more places with every block, and nothing on a network of ours ever reads them. */
const MARKS = '0x000f3df6d732807ef1319fb7b8bb8522d0beac02';
/** Empty blocks older than these many are forgotten. The service reads on from the last one that it saw, and that one is never so old. */
const EMPTY_BLOCKS = 2_000;
/**
 * What it held without what grows with every block and what nobody asks for: empty blocks, how each step of a transaction went, and the marks. So
 * it only grows from one start to the next. Blocks with a transaction stay, with it and what became of it.
 */
function trimmed(state: Hex): Hex {
  const all = JSON.parse(gunzipSync(Buffer.from(state.slice(2), 'hex')).toString('utf8')) as {
    accounts: Record<string, unknown>;
    blocks: { header: { number: Hex }; transactions: unknown[] }[];
    transactions: { info: { traces: unknown[] } }[];
  };
  const last = all.blocks.reduce((most, { header }) => Math.max(most, Number(header.number)), 0);
  delete all.accounts[MARKS];
  all.blocks = all.blocks.filter((one) => one.transactions.length > 0 || Number(one.header.number) > last - EMPTY_BLOCKS);
  for (const { info } of all.transactions) info.traces = [];
  return `0x${gzipSync(JSON.stringify(all)).toString('hex')}`;
}

async function putBack(): Promise<Pick<Kept, 'epoch' | 'contract'> | null> {
  if (!existsSync(file)) return null;
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept> | null;
    if (!isKept(kept)) throw new Error('it is not whole');
    await ask(anvil.client, 'anvil_loadState', [trimmed(kept.state)]);
    const at = await height();
    if (at !== kept.block) throw new Error(`it stands at block ${at}, and block ${kept.block} was kept`);
    return kept;
  } catch (err) {
    renameSync(file, `${file}.refused-${Date.now()}`);
    process.stderr.write(`what the practice network held could not be put back, so it begins anew: ${String(err).slice(0, 300)}\n`);
    // A half-read state may lie in this one.
    await anvil.stop();
    anvil = await begin();
    return null;
  }
}
const { epoch, contract } = (await putBack()) ?? { epoch: String(Date.now()), contract: (await furnish(anvil.client)).contract };
// From here on blocks are made below, and each is written down before the next.
await anvil.client.setAutomine(false);
// With no code there, no block leaves its mark.
await anvil.client.setCode({ address: MARKS, bytecode: '0x' });

/** Beside the last one and then in its place: a crash meanwhile leaves the last one whole. */
async function keep(): Promise<void> {
  const state = await ask<Hex>(anvil.client, 'anvil_dumpState');
  writeFileSync(`${file}.next`, JSON.stringify({ epoch, contract, block: await height(), state } satisfies Kept), { mode: 0o600 });
  renameSync(`${file}.next`, file);
}
/**
 * Each block is told what time it is. By itself Anvil goes on from the last block that was put back, so its clock is behind by all the time that
 * the network was ever away, and past two minutes the service rightly takes that for a network that stands still.
 */
async function block(): Promise<void> {
  const { timestamp } = await anvil.client.getBlock();
  const now = BigInt(Math.floor(Date.now() / 1000));
  await anvil.client.setNextBlockTimestamp({ timestamp: now > timestamp ? now : timestamp + 1n });
  await anvil.client.mine({ blocks: 1 });
  await keep();
}
/** How much older than the newest block the final one is, in seconds. */
async function finalFor(): Promise<number> {
  const [newest, final] = await Promise.all([anvil.client.getBlock(), anvil.client.getBlock({ blockTag: 'finalized' })]);
  return Number(newest.timestamp - final.timestamp);
}
let stopping = false;
const happened = async () => Number((await ask<{ pending: Hex }>(anvil.client, 'txpool_status')).pending) > 0;
let turning = Promise.resolve();
/** Not in the middle of a block, and with what was still waiting for one. */
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (code === 0) {
    await turning;
    await happened()
      .then((is) => (is ? block() : undefined))
      .catch(() => undefined);
  }
  await anvil.stop();
  clear();
  process.exit(code);
}
process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
void anvil.gone.then(() => stop(1));

await block();
// The service begins at a final block that is older than the newest one. A chain that has just begun has none yet, and it waits for one.
while (!stopping && (await finalFor()) < (FINAL_AFTER * EVERY_MS) / 1000 - 4) {
  await sleep(EVERY_MS);
  await block();
}
process.stdout.write(`READY ${JSON.stringify({ epoch, PAYOUT_DESK_CONTRACT: contract })}\n`);

turning = (async () => {
  let left = AWAKE_BLOCKS;
  let last = Date.now();
  while (!stopping) {
    await sleep(EVERY_MS);
    if (await happened()) left = AWAKE_BLOCKS;
    if (left === 0 && Date.now() - last < ASLEEP_MS) continue;
    await block();
    last = Date.now();
    left = Math.max(0, left - 1);
  }
})().catch((err: unknown) => {
  process.stderr.write(`the practice network ends: ${String(err).slice(0, 300)}\n`);
  void stop(1);
});
