import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { sleep } from '@intafaced/contracts/sleep';
import { fieldOf } from '@intafaced/feature-kit';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { isAddress, nonceManager, parseEther, parseUnits, type Address, type Hex } from 'viem';
import { CHAIN } from '../../src/chain/network.js';
import { FakeCow, type KeptBook } from '../support/fake-cow.js';
import { ADMIN, chainClient, furnish, localAccount, LocalChain, startAnvil, USDC, WETH, type LocalClient } from '../support/local-chain.js';
import { MARKS, trimmed, unpacked } from './dump.js';
import { Feeds } from './feeds.js';
import { giftsBefore, type Gift } from './gifts.js';
import { EVERY_MS, FINAL_AFTER, Pace, SPARE_STATES } from './pace.js';
import { Past } from './past.js';
import { LivePrices } from './prices.js';

/**
 * The network on which people practise: Anvil with the real code of CoW Protocol, WETH and Circle's USDC, on this machine only, and beside it a
 * stand-in for CoW's order book and for one solver. That one pays what the live book of the app's own practice exchange gives for the very amount,
 * less the fees, so an order trades when its limit can really be met and stays open when not. tooling/beta/beta-rooms.mjs runs it beside the service.
 * It goes on over restarts from what it wrote down, says READY with the moment it first began, and ends as a whole: the service then starts again on it.
 *
 *   PRACTICE_PORT          where the network listens, on this machine only
 *   PRACTICE_BOOK_PORT     where the order book listens, on this machine only. `/practice/money` there says what it gives, and gives it to a wallet once a day.
 *                          With `?wallet=` it says what that one got, and when
 *   PRACTICE_KEEP          the file that holds it all. Unreadable, it is set aside, and another network begins with another first moment
 *   PRACTICE_PRICES_URL    the practice exchange whose book gives the prices. While it gives none, nothing trades and no price is made up
 *   PRACTICE_PRICE         instead of that: one price for ETH that never moves, for a try without the app
 *   PRACTICE_EVERY_MS      a block this often instead of every two seconds, for a test that can't wait
 *   PRACTICE_ANVIL_IMAGE   run Anvil from this Docker image. Blank: the program on this computer
 */
const setting = (name: string): string => process.env[name]?.trim() ?? '';
const [port, bookPort] = [Number(setting('PRACTICE_PORT')), Number(setting('PRACTICE_BOOK_PORT'))];
const file = setting('PRACTICE_KEEP');
if (![port, bookPort].every((n) => Number.isInteger(n) && n > 0) || file === '')
  throw new Error('PRACTICE_PORT, PRACTICE_BOOK_PORT and PRACTICE_KEEP have to be set');
const [url, fixed] = [setting('PRACTICE_PRICES_URL'), setting('PRACTICE_PRICE')];
if ((url === '') === (fixed === '')) throw new Error('set PRACTICE_PRICES_URL, or PRACTICE_PRICE for a price that never moves');

/** CoW gives its solvers a new round about this often. */
const SOLVE_MS = 8_000;
/** Blocks in which nothing happened are written down together, this often. */
const QUIET_MS = 15_000;
/** Then it ends in order, and whoever runs it begins it again on what it kept, without all the empty blocks. That is after two or three days. */
const MOST_BLOCKS = 50_000;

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
  /** Everything each wallet ever got. Left out: it was kept before anybody wrote that down. */
  readonly gifts?: readonly Gift[];
  /** The name of that block, by which what stood at it and at those before is found. */
  readonly last?: Hex;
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

/** Written down with every block, so there is nothing left to do at a stop, and one that is cut short loses none of it. */
const past = new Past(`${file}.past`, FINAL_AFTER + SPARE_STATES);

/** Put back without what nobody asks for any more, so that it only grows from one start to the next, and with what stood at the blocks before. */
async function load(kept: Kept): Promise<void> {
  const dump = trimmed(unpacked(kept.state));
  const known = kept.last !== undefined && past.takeBack(kept.last);
  if (!known)
    process.stderr.write('what stood at the blocks before the last one is not there, so it can be asked again in about twelve minutes\n');
  // In one piece and past viem, which would put it all into words once more.
  const answer = await fetch(anvil.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: `{"jsonrpc":"2.0","id":1,"method":"anvil_loadState","params":["0x${await past.packed(dump)}"]}`,
    signal: AbortSignal.timeout(60_000),
  });
  const said = await answer.text();
  if (!said.includes('"result":true')) throw new Error(said.slice(0, 200));
  const at = await height();
  if (at !== kept.block) throw new Error(`it stands at block ${at}, and block ${kept.block} was kept`);
}
async function putBack(): Promise<Kept | null> {
  if (!existsSync(file)) return null;
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept> | null;
    if (!isKept(kept)) throw new Error('it is not whole');
    if (kept.ours !== OURS) throw new Error('our contracts have changed since');
    await load(kept);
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
const gifts = new Set(before?.gifts);
if (before !== null)
  try {
    for (const one of await giftsBefore(anvil.client, { known: gifts, eth: GIVES[2].amount, not: market })) gifts.add(one);
  } catch (err) {
    // The network itself is whole without it, and the next start looks again.
    process.stderr.write(`what wallets got before it was written down could not be read: ${String(err).slice(0, 200)}\n`);
  }
/** Still on their way into a block. */
const going = new Set<Gift>();
// From here on blocks are made below, and each is written down before the next.
await anvil.client.setAutomine(false);
// With no code there, no block leaves its mark.
await anvil.client.setCode({ address: MARKS, bytecode: '0x' });
const first = await height();

/** What was written down last, without the network itself, and when. */
let [wrote, wroteAt] = ['', 0];
/**
 * Beside the last one and then in its place: a crash meanwhile leaves the last one whole. `state`: when the block changed something. A block in
 * which nothing happened is written down with the next ones, and a crash before that costs nothing but a few empty blocks.
 */
async function keep({ number, hash }: { number: bigint; hash: Hex }, state: Hex | null): Promise<void> {
  const rest = JSON.stringify({ epoch, market, ours: OURS, book: cow.kept(), given: [...given], gifts: [...gifts] });
  if (state === null && rest === wrote && Date.now() - wroteAt < QUIET_MS) return;
  const all = {
    epoch,
    market,
    ours: OURS,
    block: Number(number),
    last: hash,
    state: state ?? (await ask<Hex>(anvil.client, 'anvil_dumpState')),
    book: cow.kept(),
    given: [...given],
    gifts: [...gifts],
  } satisfies Kept;
  writeFileSync(`${file}.next`, JSON.stringify(all), { mode: 0o600 });
  renameSync(`${file}.next`, file);
  [wrote, wroteAt] = [rest, Date.now()];
}
/**
 * Each block is told what time it is. By itself Anvil goes on from the last block that was put back, so its clock is behind by all the time that
 * the network was ever away, and the service rightly takes that for a network that stands still.
 */
async function block(): Promise<void> {
  const { client } = anvil;
  const { timestamp } = await client.getBlock();
  const now = BigInt(Math.floor(Date.now() / 1000));
  await client.setNextBlockTimestamp({ timestamp: now > timestamp ? now : timestamp + 1n });
  await client.mine({ blocks: 1 });
  const made = await client.getBlock();
  const state = made.transactions.length > 0 || past.isEmpty ? await ask<Hex>(client, 'anvil_dumpState') : null;
  past.add(made.hash, state && unpacked(state).accounts);
  await keep(made, state);
}

/** Fills a wallet with test coins, once a day. The service has checked whose it is. */
async function money(wallet: Address): Promise<boolean> {
  const today = new Date().toISOString().slice(0, 10);
  const last = given.get(wallet);
  if (last === today) return false;
  // Written down first, so that two questions at once give once.
  given.set(wallet, today);
  const gift = { wallet, at: Date.now(), gives: GIVES };
  gifts.add(gift);
  going.add(gift);
  try {
    // First what pays for the transactions of its own.
    const { client } = anvil;
    await client.setBalance({ address: wallet, value: (await client.getBalance({ address: wallet })) + ETH_GIVEN });
    await Promise.all([chain.give(wallet, USDC.address, USDC_GIVEN), chain.send(WETH.address, 'transfer', [wallet, WETH_GIVEN])]);
    return true;
  } catch (err) {
    if (last === undefined) given.delete(wallet);
    else given.set(wallet, last);
    gifts.delete(gift);
    throw err;
  } finally {
    going.delete(gift);
  }
}
cow.also = async (method, path, body) => {
  const { pathname, searchParams } = new URL(path, 'http://127.0.0.1');
  if (pathname !== '/practice/money') return null;
  const asked = searchParams.get('wallet')?.toLowerCase();
  if (method === 'GET' && asked === undefined) return { status: 200, body: { gives: GIVES } };
  if (method === 'GET') {
    const past = [...gifts].filter((one) => one.wallet === asked && !going.has(one)).map(({ at, gives }) => ({ at, gives }));
    return { status: 200, body: { past } };
  }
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
    wroteAt = 0;
    await block().catch((err: unknown) => process.stderr.write(`not all of it could be kept: ${String(err).slice(0, 300)}\n`));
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
  const pace = new Pace();
  const every = Number(setting('PRACTICE_EVERY_MS') || EVERY_MS);
  while (!stopping) {
    if (pace.isDue({ happened: await happened(), now: Date.now() })) await block();
    if ((await height()) - first > MOST_BLOCKS) return void stop(0);
    await sleep(every);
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
