import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeFunctionData, keccak256, pad, parseAbiItem, toHex } from 'viem';
import type { RealAccount } from '@intafaced/address-reader';
import { ZERO } from '@intafaced/ledger-client/money';
import { withDepositAccount } from '@intafaced/venue-contracts';
import { startChainDeposits } from '@intafaced/venue-sim';
import { freshFiles } from './fresh-file.testkit.js';
import { a, key, market, money, person, positionOf, send, world as worldIn, type Person, type World } from './practice.testkit.js';
import type { PublicReads } from './venue.js';

/**
 * The TEST chain as the stack runs it: a payment waits for the next block, and the exchange wants three of them. Whoever pays has the dollars gone from
 * their wallet long before the exchange has looked.
 */
const address = (n: number) => toHex(n, { size: 20 });
const route = { chainId: 84_532, token: address(20), tokenDecimals: 6, address: address(21), asset: 'USDC', confirmations: 3 };
interface Log {
  readonly from: string;
  readonly units: bigint;
  readonly block: number;
  readonly hash: string;
  readonly input: string;
}
const transferOf = (units: bigint) =>
  encodeFunctionData({ abi: [parseAbiItem('function transfer(address to, uint256 value)')], args: [route.address, units] });
const freshFile = freshFiles();
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

async function chain() {
  const state = { head: 10, answers: true, tells: true, onHead: null as null | (() => void) };
  const [logs, pool] = [[] as Log[], [] as Omit<Log, 'block'>[]];
  let sent = 0;
  const mine = (blocks = 1) => {
    for (let i = 0; i < blocks; i += 1) {
      state.head += 1;
      logs.push(...pool.splice(0).map((one) => ({ ...one, block: state.head })));
    }
  };
  const answer = (method: string, params: unknown[]) => {
    const [asked] = params as { fromBlock: string; toBlock: string }[];
    if (method === 'eth_chainId') return toHex(route.chainId);
    if (method === 'web3_clientVersion') return 'anvil/v1';
    if (method === 'eth_blockNumber') {
      const now = toHex(state.head);
      state.onHead?.();
      return now;
    }
    if (method === 'txpool_content') {
      const pending = Object.fromEntries(pool.map(({ from, input }) => [from, { 0: { from, to: route.token, input } }]));
      return { pending, queued: {} };
    }
    if (method === 'eth_getTransactionByHash') {
      const one = state.tells ? logs.find(({ hash }) => hash === params[0]) : undefined;
      return one ? { hash: one.hash, from: one.from, to: route.token, input: one.input, blockNumber: toHex(one.block) } : null;
    }
    if (method === 'eth_getLogs')
      return logs
        .filter(({ block }) => block >= Number(asked!.fromBlock) && block <= Number(asked!.toBlock))
        .map(({ from, units, block, hash }) => ({
          address: route.token,
          topics: [keccak256(toHex('Transfer(address,address,uint256)')), pad(from as `0x${string}`), pad(route.address)],
          data: toHex(units, { size: 32 }),
          blockNumber: toHex(block),
          transactionHash: hash,
          logIndex: '0x0',
          removed: false,
        }));
    return true;
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (!state.answers) return void res.end(JSON.stringify({ id, jsonrpc: '2.0', error: { code: -32602, message: 'away' } }));
    res.end(JSON.stringify({ id, jsonrpc: '2.0', result: answer(method, params ?? []) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closing.push(() => server.close());
  return {
    state,
    mine,
    /** `behind`: what the wallet signed after the transfer itself. */
    pays(who: Person, dollars: number, behind: (transfer: string) => string = (transfer) => transfer) {
      const units = BigInt(dollars) * 10n ** 6n;
      const input = behind(transferOf(units));
      pool.push({ from: who.wallet.address.toLowerCase(), units, hash: toHex(++sent, { size: 32 }), input });
    },
    rpcUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  };
}
/** The watcher looks once when it starts, and then not for an hour: so what is found, is found because somebody asked. */
async function world(addresses: PublicReads | null = null) {
  const [w, c] = [worldIn({ path: freshFile(), ...(addresses && { addresses }) }), await chain()];
  const begin = async () => {
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    closing.push(await startChainDeposits({ sim: w.venue, route, rpcUrl: c.rpcUrl, intervalMs: 3_600_000 }));
  };
  await begin();
  const restart = async () => {
    closing.pop()!();
    w.restart();
    await begin();
  };
  return { w, c, restart };
}
const seen = async (w: World, who: Person) => (await w.venue.practiceRuns(who.account)).value;
const begins = async (w: World, who: Person, turn: string) => (await w.venue.startRun(who.account, { turn, start: a('100000') })).value;
const trades = async (w: World, who: Person) => {
  await send(w, who, market('buy', { amount: '0.1', price: '101000' }));
  await send(w, who, market('sell', { amount: '0.1', price: '99000', reduceOnly: true }));
};
const came = async (w: World, who: Person) => (await w.venue.arrivals(who.account)).value.map(({ amount }) => amount);

describe('a deposit that is under way while another account takes the place of the one it was sent to', () => {
  // Catches: dollars gone from the wallet that land on the account that came after, because the exchange hadn't looked at the chain yet.
  it.each([
    ['sent, and in no block yet', 0],
    ['in a block that nobody has read', 1],
  ])('holds a fresh start back while it is %s, and is credited once to the account it was sent to', async (_, blocks) => {
    const { w, c } = await world();
    const who = person(`under-way-${blocks}`);
    await trades(w, who);
    const [first, had] = [await seen(w, who), await money(w, who)];
    // nothing here has noticed it, so the page offers the fresh start
    c.pays(who, 6);
    c.mine(blocks);
    expect((await seen(w, who)).holds).toBe(null);
    for (const press of [0, 1]) {
      expect(await begins(w, who, first.turn), `press ${press}`).toMatchObject({ stands: first.stands, refused: 'money_on_its_way' });
    }
    expect(await money(w, who)).toBe(had);

    c.mine(3);
    const next = await begins(w, who, first.turn);
    const worth = a(had) + a('6');
    expect(next).toMatchObject({ refused: null, now: { worth: a('100000') }, kept: [{ run: first.stands, worth }] });
    expect([await money(w, who), await came(w, who)]).toEqual(['100000', []]);

    // the way back is held the same way, and each account keeps what was sent to it
    c.pays(who, 7);
    const back = async () => (await w.venue.bringRunBack(who.account, { turn: next.turn, run: first.stands })).value;
    expect(await back()).toMatchObject({ stands: next.stands, refused: 'money_on_its_way' });
    c.mine(4);
    expect(await back()).toMatchObject({ stands: first.stands, refused: null, now: { worth }, kept: [{ worth: a('100007') }] });
    expect(await came(w, who)).toEqual([a('6')]);
  });

  // Catches: one person's deposit that holds back everybody.
  it('holds back nobody else', async () => {
    const { w, c } = await world();
    const [ann, ben] = [person('ann'), person('ben')];
    const his = await seen(w, ben);
    await seen(w, ann);
    c.pays(ann, 6);
    expect(await begins(w, ben, his.turn)).toMatchObject({ refused: null, now: { worth: a('100000') } });
  });

  // Catches: a chain that can't be read taken for one with nothing on it.
  it('leaves everything as it is while nobody can say, and goes on once somebody can', async () => {
    const { w, c } = await world();
    const who = person('away');
    await trades(w, who);
    const first = await seen(w, who);
    c.pays(who, 6);
    c.mine(4);
    c.state.answers = false;
    await expect(begins(w, who, first.turn)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect((await seen(w, who)).turn).toBe(first.turn);
    c.state.answers = true;
    expect(await begins(w, who, first.turn)).toMatchObject({ refused: null, kept: [{ run: first.stands }] });
    expect(await came(w, who)).toEqual([]);
  });

  // Catches: a payment that gets into a block between the look at what waits and the look at the blocks, and is in neither.
  it('misses none that gets into a block while it looks, also for two presses at once', async () => {
    const { w, c } = await world();
    const who = person('between');
    await trades(w, who);
    const [first, had] = [await seen(w, who), await money(w, who)];
    c.pays(who, 6);
    c.state.onHead = () => c.mine();
    const both = await Promise.all([begins(w, who, first.turn), begins(w, who, first.turn)]);
    expect(both).toMatchObject([{ refused: 'money_on_its_way' }, { refused: 'money_on_its_way' }]);
    c.state.onHead = null;
    c.mine(3);
    const [one, two] = await Promise.all([begins(w, who, first.turn), begins(w, who, first.turn)]);
    expect(two).toMatchObject({ stands: one.stands, refused: null, kept: [{ run: first.stands, worth: a(had) + a('6') }] });
  });
});

/** A made-up public account with nothing in it but dollars. */
const copied = `0x${'c0'.repeat(20)}`;
const publicAccount = {
  account: async (): Promise<RealAccount> => ({
    money: 'together',
    lists: [{ list: '', token: 0, worth: ZERO, positions: [] }],
    coins: [{ token: 0, name: 'USDC', total: a('5000') }],
    orders: [],
    ordersCut: false,
    sliced: [],
    leverage: new Map(),
    atMs: Date.parse('2026-12-22T10:10:00Z'),
    steady: true,
  }),
  coins: async () => ({ prices: new Map([[0, a('1')]]), pairs: new Map(), named: new Map([['USDC', 0]]) }),
  volume: async () => new Map(),
  role: async () => ({ is: 'never used' as const }),
  others: async () => [],
  loans: async () => [],
  traders: async () => [],
  fills: async () => ({ fromMs: null, lines: [] }),
  fillsByTime: async () => ({ fromMs: 0, lines: [], truncated: false }),
  funding: async () => [],
  record: async () => ({ now: { worth: a('5000'), futures: ZERO }, points: [], futures: [] }),
  moves: async () => ({ fromMs: null, lines: [] }),
} satisfies PublicReads;

const copyOf = async (w: World, who: Person) => (await w.venue.accountCopy(who.account)).value;
const refusedNothing = async (done: Promise<{ readonly value: { readonly refused: unknown } }>) =>
  expect((await done).value.refused).toBe(null);
const again = async (w: World, who: Person) =>
  void expect(await begins(w, who, (await seen(w, who)).turn)).toMatchObject({ refused: null });
const bringsBack = async (w: World, who: Person, run: string) =>
  refusedNothing(w.venue.bringRunBack(who.account, { turn: (await seen(w, who)).turn, run }));
const undoes = async (w: World, who: Person) =>
  refusedNothing(w.venue.undoCopy(who.account, { stands: (await seen(w, who)).stands, evenTraded: true }));
/** Whoever has traded says so once more, anybody else has the copy as soon as it is read. */
async function copies(w: World, who: Person) {
  await w.venue.readForCopy(who.account, { address: copied });
  const { reading, copy, stands } = await vi.waitFor(async () => {
    const now = await copyOf(w, who);
    expect(now.copy?.reading === now.reading?.id || now.refused !== null).toBe(true);
    return now;
  });
  if (copy?.reading !== reading?.id) await refusedNothing(w.venue.copyAccount(who.account, { reading: reading!.id, over: stands }));
}
/** Has the exchange read the chain, with a press that changes nothing. */
const look = (w: World, who: Person) => begins(w, who, 'a turn of long ago');
/** The same numbers for the same seed. */
const rolls = (seed: number) => {
  let state = BigInt(seed);
  return (sides: number): number => {
    state = (state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & 0xffff_ffff_ffff_ffffn;
    return Number((state >> 33n) % BigInt(sides));
  };
};
/** The worth of every account the person can see or bring back. */
const worths = async (w: World, who: Person) => {
  const { now, kept } = await seen(w, who);
  return Object.fromEntries([now, ...kept].map(({ run, worth }) => [run, worth]));
};

/** What puts another account there, and the way back to the one before. */
const switches = {
  'begins again': { first: async () => {}, does: again, back: bringsBack },
  'brings one back': {
    first: async (w: World, who: Person) => {
      await trades(w, who);
      await again(w, who);
    },
    does: async (w: World, who: Person) => bringsBack(w, who, (await seen(w, who)).kept[0]!.run),
    back: bringsBack,
  },
  copies: { first: async () => {}, does: copies, back: undoes },
  'takes a copy back': { first: copies, does: undoes, back: bringsBack },
} as const;

describe('a deposit that names the account it was confirmed for', () => {
  const ways = (Object.keys(switches) as (keyof typeof switches)[]).flatMap((how) => [[how, 'used'] as const, [how, 'unused'] as const]);

  // Catches: dollars confirmed for an account and credited to whichever one stands there when they land.
  it.each(ways)('reaches it once when the person %s first, though it was %s, and through a restart', async (how, was) => {
    const { w, c, restart } = await world(publicAccount);
    const who = person(`${how} ${was}`);
    const { first, does, back } = switches[how];
    await first(w, who);
    if (was === 'used') await trades(w, who);
    const { stands: meant, now } = await seen(w, who);
    await does(w, who);
    const { stands } = await seen(w, who);
    expect(stands).not.toBe(meant);
    const before = await worths(w, who);

    c.pays(who, 6, (transfer) => withDepositAccount(transfer, meant));
    c.mine(1);
    await look(w, who);
    // seen, and not deep enough yet: the service stops exactly here
    await restart();
    expect(await worths(w, who)).toEqual(before);
    c.mine(3);
    for (let i = 0; i < 2; i += 1) await look(w, who);
    await restart();

    expect((await seen(w, who)).stands).toBe(stands);
    expect([(await worths(w, who))[stands], await came(w, who)]).toEqual([before[stands], []]);
    expect((await copyOf(w, who)).paidElsewhere).toHaveLength(1);
    await back(w, who, meant);
    expect(await seen(w, who)).toMatchObject({ stands: meant, now: { worth: now.worth! + a('6') } });
    expect(await came(w, who)).toEqual([a('6')]);
    expect((await w.venue.deposits(who.account)).value).toMatchObject([{ status: 'credited', amount: a('6') }]);
    expect((await worths(w, who))[stands] ?? before[stands]).toBe(before[stands]);
  });

  // Catches: two payments at once for two accounts, and one of them that gets both.
  it('reaches each of two accounts that were paid for at once', async () => {
    const { w, c } = await world();
    const who = person('both pay');
    await trades(w, who);
    const { stands: one } = await seen(w, who);
    await again(w, who);
    const { stands: two } = await seen(w, who);
    const before = await worths(w, who);
    c.pays(who, 20, (transfer) => withDepositAccount(transfer, one));
    c.mine(1);
    c.pays(who, 25, (transfer) => withDepositAccount(transfer, two));
    c.mine(3);
    await look(w, who);
    expect(await worths(w, who)).toEqual({ [one]: before[one]! + a('20'), [two]: before[two]! + a('25') });
  });

  // Catches: what was open on an account that a copy took the place of, changed or closed by the dollars that reach it.
  it('leaves a trade alone that is open on an account set aside', async () => {
    const { w, c } = await world(publicAccount);
    const who = person('open trade');
    await send(w, who, market('buy', { amount: '0.1', price: '101000' }));
    const [{ stands: meant }, had, held] = [await seen(w, who), await money(w, who), await positionOf(w, who)];
    await copies(w, who);
    c.pays(who, 6, (transfer) => withDepositAccount(transfer, meant));
    c.mine(4);
    await look(w, who);
    await undoes(w, who);
    expect((await seen(w, who)).stands).toBe(meant);
    expect(await money(w, who)).toBe(String(Number(had) + 6));
    expect(await positionOf(w, who)).toMatchObject({ size: held!.size, entryPrice: held!.entryPrice });
  });

  // Catches: a number that anybody can write, and that puts dollars on somebody else's account or quietly on another one.
  it('is credited nowhere when it names an account of somebody else, none at all, or half of one', async () => {
    const { w, c } = await world();
    const [who, other] = [person('names another'), person('is named')];
    const [mine, theirs] = [await seen(w, who), await seen(w, other)];
    const before = [await worths(w, who), await worths(w, other)];
    c.pays(who, 6, (transfer) => withDepositAccount(transfer, theirs.stands));
    c.mine(1);
    c.pays(who, 7, (transfer) => withDepositAccount(transfer, '999'));
    c.mine(1);
    c.pays(who, 8, (transfer) => withDepositAccount(transfer, mine.stands).slice(0, -2));
    c.mine(3);
    await look(w, who);
    expect([await worths(w, who), await worths(w, other)]).toEqual(before);
    expect([await came(w, who), await came(w, other)]).toEqual([[], []]);
    expect((await w.venue.deposits(who.account)).value.map(({ status }) => status)).toEqual(Array(3).fill('not_credited'));
    // it holds nothing up
    await again(w, who);
  });

  // Catches: a payment from any other wallet, or with bytes of its own behind it, that is taken for one that names an account.
  it('is for the account that stands there when it names none', async () => {
    const { w, c } = await world();
    const who = person('names none');
    await seen(w, who);
    c.pays(who, 6);
    c.mine(1);
    c.pays(who, 7, (transfer) => `${transfer}${'ab'.repeat(32)}`);
    c.mine(3);
    await look(w, who);
    expect(await came(w, who)).toEqual([a('6'), a('7')]);
  });

  // Catches: a node that lists the transfer and can't show the transaction, so that the dollars go to whoever stands there.
  it('waits while nobody can read what it names, and arrives once somebody can', async () => {
    const { w, c } = await world();
    const who = person('unread');
    await trades(w, who);
    const { stands: meant } = await seen(w, who);
    await again(w, who);
    const before = await worths(w, who);
    c.pays(who, 6, (transfer) => withDepositAccount(transfer, meant));
    c.mine(4);
    c.state.tells = false;
    await expect(look(w, who)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(await worths(w, who)).toEqual(before);
    c.state.tells = true;
    await look(w, who);
    expect(await worths(w, who)).toEqual({ ...before, [meant]: before[meant]! + a('6') });
  });

  // Catches: any order of payments, changes of account, failed reads and restarts in which a dollar is lost, comes twice or lies on another account.
  it.each([1, 2, 3, 5, 6, 7])('adds up whatever happens in between, day %i', async (seed) => {
    const { w, c, restart } = await world(publicAccount);
    const who = person(`any order ${seed}`);
    const roll = rolls(seed);
    const paid = new Map<string, number>();
    await seen(w, who);
    for (let step = 0; step < 40; step += 1) {
      const { stands, kept, turn } = await seen(w, who);
      if (!paid.has(stands)) paid.set(stands, 0);
      const known = [...paid.keys()];
      const what = roll(9);
      // what is on its way holds a change back, so now and then it lands first
      if (what >= 3 && what <= 6 && roll(4) > 0) c.mine(4);
      if (what < 2) {
        // now and then for one that stood there long ago: a wallet can take its time
        const run = known[roll(known.length)]!;
        const dollars = 5 + roll(90);
        paid.set(run, paid.get(run)! + dollars);
        c.pays(who, dollars, (transfer) => withDepositAccount(transfer, run));
      } else if (what === 2) c.mine(1 + roll(3));
      else if (what === 3) await begins(w, who, turn);
      else if (what === 4 && kept.length > 0) await w.venue.bringRunBack(who.account, { turn, run: kept[roll(kept.length)]!.run });
      else if (what === 5) await w.venue.undoCopy(who.account, { stands, evenTraded: false });
      else if (what === 6 && !(await copyOf(w, who)).copy) {
        await w.venue.readForCopy(who.account, { address: copied });
        await vi.waitFor(async () => {
          const { reading, copy, refused } = await copyOf(w, who);
          expect(refused !== null || copy?.reading === reading?.id).toBe(true);
        });
      } else if (what === 7) {
        // stops right after the dollars are written, before the list says so
        const once = vi.spyOn(w.venue, 'trackChainDeposit').mockImplementation(() => {
          throw new Error('stopped here');
        });
        await look(w, who).catch(() => undefined);
        once.mockRestore();
        await restart();
      } else if (what === 8) await look(w, who);
    }
    c.mine(4);
    await look(w, who);
    await restart();
    const db = new DatabaseSync(await w.copy(), { readOnly: true });
    const rows = db.prepare("SELECT account, amount FROM entries WHERE kind = 'deposit'").all() as { account: number; amount: string }[];
    db.close();
    const got: Record<string, bigint> = {};
    for (const { account, amount } of rows) got[account] = (got[account] ?? ZERO) + BigInt(amount);
    const meant = [...paid].flatMap(([run, dollars]) => (dollars > 0 ? [[run, a(String(dollars))] as const] : []));
    expect(meant.length).toBeGreaterThan(1);
    expect(got).toEqual(Object.fromEntries(meant));
    // and whoever paid can get at all of it: it stands there, is kept, or comes back when the copy goes
    const reach = new Set<string>();
    for (let copy = true; copy;) {
      const { stands, kept } = await seen(w, who);
      for (const run of [stands, ...kept.map(({ run }) => run)]) reach.add(run);
      copy = (await copyOf(w, who)).copy !== null;
      if (copy) await undoes(w, who);
    }
    expect(Object.keys(got).filter((run) => !reach.has(run))).toEqual([]);
  });

  // Catches: a deposit for the main account that ends on one beside it, where a strategy trades with it.
  it('never reaches an account beside the main one, whichever number it names', async () => {
    const { w, c } = await world();
    const who = person('has one beside');
    const { stands: meant } = await seen(w, who);
    await send(w, who, { kind: 'create_sub_account', name: 'Grid', subAccountKey: key('beside') });
    const besideOf = async () =>
      (await w.venue.subAccounts(who.account)).value.map(({ subAccount }) => ({ ...who.account, subAccount }))[0]!;
    const beside = await besideOf();
    const number = (await w.venue.balances(beside)).account!;
    expect(number).not.toBe(meant);
    await again(w, who);
    const before = await worths(w, who);
    c.pays(who, 6, (transfer) => withDepositAccount(transfer, meant));
    c.mine(1);
    c.pays(who, 7, (transfer) => withDepositAccount(transfer, number));
    c.mine(3);
    await look(w, who);
    expect((await seen(w, who)).now.worth).toBe(a('100000'));
    await bringsBack(w, who, meant);
    expect(before).not.toHaveProperty(number);
    expect(await came(w, who)).toEqual([a('6')]);
    expect(await besideOf()).toEqual(beside);
    expect([(await w.venue.arrivals(beside)).value, (await w.venue.balances(beside)).value.filter(({ total }) => total > ZERO)]).toEqual([
      [],
      [],
    ]);
  });
});
