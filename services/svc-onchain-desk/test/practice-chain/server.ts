import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sleep } from '@intafaced/contracts/sleep';
import { fieldOf } from '@intafaced/feature-kit';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { isAddress, nonceManager, parseEther, parseUnits, toHex, type Address, type Hex } from 'viem';
import { CHAIN } from '../../src/chain/network.js';
import { FakeCow, type KeptBook } from '../support/fake-cow.js';
import { ADMIN, chainClient, furnish, localAccount, LocalChain, startAnvil, USDC, WETH, type LocalClient } from '../support/local-chain.js';
import { Feeds } from './feeds.js';
import { LivePrices } from './prices.js';

/**
 * The network on which people practise: Anvil with the real code of CoW Protocol, WETH and Circle's USDC, on this machine only, and beside it a
 * stand-in for CoW's order book and for one solver. That one pays what the live book of the app's own practice exchange gives for the very amount,
 * less the fees, so an order trades when its limit can really be met and stays open when not. tooling/beta/beta-rooms.mjs runs it beside the service.
 * It goes on over restarts from what it wrote down, says READY with the moment it first began, and ends as a whole: the service then starts again on it.
 *
 *   PRACTICE_PORT          where the network listens, on this machine only
 *   PRACTICE_BOOK_PORT     where the order book listens, on this machine only. `/practice/money` there says what it gives, and gives it to a wallet once a day
 *   PRACTICE_KEEP          the file that holds it all. Unreadable, it is set aside, and another network begins with another first moment
 *   PRACTICE_PRICES_URL    the practice exchange whose book gives the prices. While it gives none, nothing trades and no price is made up
 *   PRACTICE_PRICE         instead of that: one price for ETH that never moves, for a try without the app
 *   PRACTICE_ANVIL_IMAGE   run Anvil from this Docker image. Blank: the program on this computer
 */
const setting = (name: string): string => process.env[name]?.trim() ?? '';
const [port, bookPort] = [Number(setting('PRACTICE_PORT')), Number(setting('PRACTICE_BOOK_PORT'))];
const file = setting('PRACTICE_KEEP');
if (![port, bookPort].every((n) => Number.isInteger(n) && n > 0) || file === '')
  throw new Error('PRACTICE_PORT, PRACTICE_BOOK_PORT and PRACTICE_KEEP have to be set');
const [url, fixed] = [setting('PRACTICE_PRICES_URL'), setting('PRACTICE_PRICE')];
if ((url === '') === (fixed === '')) throw new Error('set PRACTICE_PRICES_URL, or PRACTICE_PRICE for a price that never moves');

/** A block this often after something happened, and for some time after that. */
const EVERY_MS = 2_000;
const AWAKE_BLOCKS = 60;
/** And this often while nobody does anything: as on the public network. A part of a repeated order opens with a block, so it may not be long. */
const ASLEEP_MS = 12_000;
/** A block is final when it is more than 700 seconds old, as the service asks for on the public network too. */
const FINAL_AFTER = 360;
/** The service asks what stood at the final block, and some blocks may come between its two questions. */
const SPARE_STATES = 40;
/** CoW gives its solvers a new round about this often. */
const SOLVE_MS = 8_000;

/** Test coins for a wallet, once a day. TEST values. */
const GIVES = [
  { symbol: 'USDC', amount: '10000' },
  { symbol: 'WETH', amount: '5' },
  { symbol: 'ETH', amount: '1' },
] as const;
const [USDC_GIVEN, WETH_GIVEN, ETH_GIVEN] = [
  parseUnits(GIVES[0].amount, USDC.decimals),
  parseEther(GIVES[1].amount),
  parseEther(GIVES[2].amount),
];

const OURS = Object.values(NETWORK.ours).join(' ');

interface Kept {
  /** When this network first began, in milliseconds. The service's tables carry it in their name. */
  readonly epoch: string;
  readonly market: Address;
  /** Where our contracts stand. With another version of them it begins anew. */
  readonly ours: string;
  readonly block: number;
  readonly state: Hex;
  readonly book: KeptBook;
  /** The last day on which each wallet got test coins. */
  readonly given: readonly (readonly [Address, string])[];
  /** It was stopped in order, and `states` holds what stood at each of these, from the oldest one to the last. */
  readonly blocks?: readonly Hex[];
}
const isKept = (x: Partial<Kept> | null): x is Kept =>
  typeof x?.epoch === 'string' &&
  typeof x.market === 'string' &&
  typeof x.block === 'number' &&
  typeof x.state === 'string' &&
  Array.isArray(x.book?.orders) &&
  Array.isArray(x.book.appData) &&
  Array.isArray(x.given);

const begin = () =>
  startAnvil(CHAIN.id, {
    port,
    image: setting('PRACTICE_ANVIL_IMAGE'),
    finalAfter: FINAL_AFTER,
    spare: SPARE_STATES,
    // What it held is put back in one request, and that soon is larger than the 2 MB it takes by itself.
    more: ['--no-request-size-limit'],
  });
let anvil = await begin();
/** What viem has no words for. */
const ask = <T>(client: LocalClient, method: string, params: readonly unknown[] = []): Promise<T> =>
  client.request({ method, params } as never) as Promise<T>;
const height = async () => Number(await ask<Hex>(anvil.client, 'eth_blockNumber'));

/**
 * What stood at each block since the final one. Without it nobody can ask about the final block for as long after a start as a block takes to become
 * final, so what a person stopped would not be final either, and a day with many starts has no end of that. It is far larger than the last state
 * alone, so it is written once, at the stop, and put in order at the next start, when nobody waits to end it.
 */
const states = `${file}.states`;
async function post(body: string): Promise<Buffer> {
  const [headers, signal] = [{ 'content-type': 'application/json' }, AbortSignal.timeout(60_000)];
  const answer = await fetch(anvil.url, { method: 'POST', headers, body, signal });
  return Buffer.from(await answer.arrayBuffer());
}
async function keepStates(): Promise<void> {
  const answer = await post('{"jsonrpc":"2.0","id":1,"method":"anvil_dumpState","params":[true]}');
  const from = answer.indexOf('"0x');
  const to = answer.indexOf('"', from + 1);
  if (from < 0 || to < 0) throw new Error(`it gave no states: ${answer.subarray(0, 200).toString('utf8')}`);
  writeFileSync(`${states}.next`, answer.subarray(from + 3, to), { mode: 0o600 });
  renameSync(`${states}.next`, states);
}
/** The blocks whose states it still has, from the oldest one on. */
async function blocksWithStates(): Promise<readonly Hex[]> {
  const last = await height();
  const asked = Array.from({ length: Math.min(last + 1, FINAL_AFTER + SPARE_STATES) }, (_, back) => ({
    jsonrpc: '2.0',
    id: last - back,
    method: 'eth_getBlockByNumber',
    params: [toHex(last - back), false],
  }));
  const answers = JSON.parse((await post(JSON.stringify(asked))).toString('utf8')) as { id: number; result: { hash: Hex } }[];
  return answers.toSorted((x, y) => x.id - y.id).map(({ result }) => result.hash);
}
/**
 * Anvil writes the states down in no order, and forgets them later in the order in which it read them: so the oldest has to come first, or the one of
 * the final block is gone after a few new blocks. Each stands as `["0x…",{…}]` in one list, and that list is the last thing in what it wrote.
 */
function inOrder(all: Buffer, blocks: readonly Hex[]): Buffer {
  const list = all.indexOf('"historical_states":[') + '"historical_states":['.length;
  const starts: number[] = [];
  // A hash has 66 characters, and nothing else that long begins a list and has an object after it.
  for (let at = list; at >= list; at = all.indexOf('["0x', at + 1)) if (all.toString('latin1', at + 68, at + 71) === '",{') starts.push(at);
  const end = all.lastIndexOf(']');
  if (starts[0] !== list || all.toString('latin1', end) !== ']}') throw new Error('the states are written in a way that nobody here knows');
  const at = new Map(
    starts.map((start, i) => [all.toString('latin1', start + 2, start + 68), [start, (starts[i + 1] ?? end + 1) - 1] as const]),
  );
  const found = blocks.flatMap((hash) => {
    const [start, stop] = at.get(hash) ?? [];
    return start === undefined ? [] : [all.subarray(start, stop)];
  });
  if (found.length === 0) throw new Error('there is no state of any of its blocks');
  const comma = Buffer.from(',');
  return Buffer.concat([all.subarray(0, list), ...found.flatMap((one, i) => (i === 0 ? [one] : [comma, one])), Buffer.from(']}')]);
}
/** False: they aren't there, or can't be read. Then the last state alone is put back, as after a crash. */
async function putStatesBack({ block, blocks }: Partial<Kept>): Promise<boolean> {
  if (blocks === undefined || !existsSync(states)) return false;
  try {
    const ordered = gzipSync(inOrder(gunzipSync(Buffer.from(readFileSync(states, 'latin1'), 'hex')), blocks), { level: 1 });
    const answer = await post(`{"jsonrpc":"2.0","id":1,"method":"anvil_loadState","params":["0x${ordered.toString('hex')}"]}`);
    if (answer.includes('"error"')) throw new Error(answer.subarray(0, 200).toString('utf8'));
    if ((await height()) !== block) throw new Error('they are of another block');
    return true;
  } catch (err) {
    process.stderr.write(`the states before the last one could not be put back: ${String(err).slice(0, 300)}\n`);
    await anvil.stop();
    anvil = await begin();
    return false;
  }
}

async function putBack(): Promise<Kept | null> {
  if (!existsSync(file)) return null;
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept> | null;
    if (!isKept(kept)) throw new Error('it is not whole');
    if (kept.ours !== OURS) throw new Error('our contracts have changed since');
    if (!(await putStatesBack(kept))) await ask(anvil.client, 'anvil_loadState', [kept.state]);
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
const before = await putBack();
const { epoch, market } = before ?? { epoch: String(Date.now()), market: await furnish(anvil.client) };
/** Whoever fills wallets and writes prices sends several at once, so their transactions are numbered here and stand in one block. */
const many = chainClient(anvil.url, { ...localAccount(ADMIN), nonceManager });
const chain = new LocalChain(anvil.url, many, market, anvil.stop);
const prices = new LivePrices(url === '' ? { fixed } : { url });
const cow = new FakeCow(chain, prices.out);
if (before !== null) cow.putBack(before.book);
// Ready to hand out, for thousands of wallets.
else await chain.send(WETH.address, 'deposit', [], parseEther('100000'));
const given = new Map(before?.given);
// From here on blocks are made below, and each is written down before the next.
await anvil.client.setAutomine(false);

/** Beside the last one and then in its place: a crash meanwhile leaves the last one whole. */
async function keep(blocks?: readonly Hex[]): Promise<void> {
  const state = await ask<Hex>(anvil.client, 'anvil_dumpState');
  const all = {
    epoch,
    market,
    ours: OURS,
    block: await height(),
    state,
    book: cow.kept(),
    given: [...given],
    ...(blocks && { blocks }),
  } satisfies Kept;
  writeFileSync(`${file}.next`, JSON.stringify(all), { mode: 0o600 });
  renameSync(`${file}.next`, file);
}
/**
 * Each block is told what time it is. By itself Anvil goes on from the last block that was put back, so its clock is behind by all the time that
 * the network was ever away, and the service rightly takes that for a network that stands still.
 */
async function block(): Promise<void> {
  const { timestamp } = await anvil.client.getBlock();
  const now = BigInt(Math.floor(Date.now() / 1000));
  await anvil.client.setNextBlockTimestamp({ timestamp: now > timestamp ? now : timestamp + 1n });
  await anvil.client.mine({ blocks: 1 });
  await keep();
}

/** Fills a wallet with test coins, once a day. The service has checked whose it is. */
async function money(wallet: Address): Promise<boolean> {
  const today = new Date().toISOString().slice(0, 10);
  const last = given.get(wallet);
  if (last === today) return false;
  // Written down first, so that two questions at once give once.
  given.set(wallet, today);
  try {
    // First what pays for the transactions of its own.
    const { client } = anvil;
    await client.setBalance({ address: wallet, value: (await client.getBalance({ address: wallet })) + ETH_GIVEN });
    await Promise.all([chain.give(wallet, USDC.address, USDC_GIVEN), chain.send(WETH.address, 'transfer', [wallet, WETH_GIVEN])]);
    return true;
  } catch (err) {
    if (last === undefined) given.delete(wallet);
    else given.set(wallet, last);
    throw err;
  }
}
cow.also = async (method, path, body) => {
  if (path !== '/practice/money') return null;
  if (method === 'GET') return { status: 200, body: { gives: GIVES } };
  const wallet = fieldOf(body, 'wallet');
  if (typeof wallet !== 'string' || !isAddress(wallet, { strict: false })) return { status: 400, body: { errorType: 'NoWallet' } };
  return { status: 200, body: { given: await money(wallet.toLowerCase() as Address) } };
};

let stopping = false;
const happened = async () => Number((await ask<{ pending: Hex }>(anvil.client, 'txpool_status')).pending) > 0;
let turning = Promise.resolve();
/** Not in the middle of a block, and with what was still waiting for one. */
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  prices.stop();
  if (code === 0) {
    await turning;
    await happened()
      .then((is) => (is ? block() : keep()))
      // Whoever ends us waits only so long. Until this is done, what the last block wrote down stands.
      .then(keepStates)
      .then(async () => keep(await blocksWithStates()))
      .catch((err: unknown) => process.stderr.write(`not all of it could be kept: ${String(err).slice(0, 300)}\n`));
  }
  await cow.stop();
  await anvil.stop();
  process.exit(code);
}
process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
void anvil.gone.then(() => stop(1));
const failed = (err: unknown) => {
  process.stderr.write(`the practice network ends: ${String(err).slice(0, 300)}\n`);
  void stop(1);
};

turning = (async () => {
  let left = AWAKE_BLOCKS;
  let last = 0;
  while (!stopping) {
    if (await happened()) left = AWAKE_BLOCKS;
    if (left > 0 || Date.now() - last >= ASLEEP_MS) {
      await block();
      last = Date.now();
      left = Math.max(0, left - 1);
    }
    await sleep(EVERY_MS);
  }
})().catch(failed);

const feeds = new Feeds(chain, prices);
// Without a price nothing can be ordered, so it waits a little for the first one. The exchange may still be starting, and then it comes later.
const FIRST_PRICE_MS = 60_000;
for (const since = Date.now(); prices.middle() === null && Date.now() - since < FIRST_PRICE_MS;) await sleep(EVERY_MS);
await feeds.look().catch((err: unknown) => process.stderr.write(`the first price could not be written: ${String(err).slice(0, 200)}\n`));
await cow.start(bookPort, SOLVE_MS);
process.stdout.write(`READY ${JSON.stringify({ epoch })}\n`);

while (!stopping) {
  await sleep(EVERY_MS);
  await feeds.look().catch((err: unknown) => {
    if (!stopping) process.stderr.write(`a price could not be written, trying again: ${String(err).slice(0, 200)}\n`);
  });
}
