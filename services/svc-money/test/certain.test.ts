import { hexOf, sure } from '@intafaced/feature-kit';
import { until } from '@intafaced/feature-test-kit';
import { MoneyUnanswered, toUnits, type MoneyPromise, type TakeAnswer, type Terms } from '@intafaced/money-contract';
import { Dice, type ProviderOptions } from '@intafaced/pretend-chain';
import postgres from 'postgres';
import { afterEach, expect, it } from 'vitest';
import { Service, type Options } from './support/world.js';

/**
 * What is written down for good is what the network keeps for good. Two copies of the service on the same tables ask an address with several nodes behind
 * it: some are behind, and some sit on the branch that the network has left, where the same payment had the other end.
 */
let service: Service | null = null;
const world = async (options?: Options): Promise<Service> => (service = await Service.start(options));
afterEach(async () => {
  await service?.stop();
  service = null;
});

const USER = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
let made = 0;
const terms = (s: Service, amount: string, seconds = 3_600): Terms => {
  const n = ++made;
  return {
    key: `sure:${n}`,
    amount,
    to: `0x${'2b'.repeat(20)}`,
    toUser: null,
    nonce: `0x${String(n).padStart(64, '0')}`,
    validFrom: null,
    diesAt: new Date((s.network.seconds + seconds) * 1_000).toISOString(),
    what: { kind: 'purchase', title: 'A book', payee: null },
    refunds: null,
  };
};
const MIXED: ProviderOptions = {
  nodes: [
    { name: 'fine', kind: 'fine', weight: 3 },
    { name: 'left', kind: 'left', remembersReplaced: true, weight: 2 },
    { name: 'left-and-sure', kind: 'left', callsOwnFinal: true, weight: 1 },
    { name: 'late', kind: 'behind', blocks: 3 },
    { name: 'far-behind', kind: 'behind', blocks: 30 },
  ],
  faults: { dropped: 0.01, null: 0.01 },
};
const isOver = ({ state }: MoneyPromise): boolean => state === 'final' || state === 'released';
/** What the token says became of it, in the words of a promise. */
function truth(s: Service, wallet: string, { nonce, diesAt }: Terms): string {
  const fate = s.usdc.fate(hexOf(wallet), hexOf(nonce));
  if (fate !== null) return fate === 'used' ? 'final' : 'stopped';
  return Date.parse(diesAt) / 1_000 <= Math.floor(s.network.final.ms / 1_000) ? 'ran_out' : 'taken';
}

const FIRST = Number(process.env.STORY ?? 1);
it.each([FIRST, FIRST + 1, FIRST + 2])(
  'nodes on two branches, two copies (%i): what is said to be over ended just like that at the token',
  async (seed) => {
    const s = await world({ mix: { ...MIXED, seed }, copies: 2 });
    const dice = new Dice(`certain ${seed}`);
    const door = s.door('people-pay');
    const watches = [s.running, ...s.others.map(({ running }) => running)].map(({ watch }) => watch);
    const look = async (rounds: number) => {
      for (let i = 0; i < rounds; i++)
        await Promise.all((dice.chance(0.3) ? watches : [dice.one(watches)]).map((watch) => watch.look().catch(() => null)));
    };
    const all: { readonly wallet: string; readonly one: Terms }[] = [];
    const over = new Map<string, string>();
    const nothingChangesAnyMore = async (): Promise<void> => {
      for (const { wallet, one } of all) {
        const said = sure(await door.read({ userId: USER, wallet, key: one.key }));
        const now = JSON.stringify([said.state, said.why, said.fact]);
        if (over.has(one.key)) expect(now, one.key).toBe(over.get(one.key));
        else if (isOver(said)) over.set(one.key, now);
      }
    };
    for (let turn = 0; turn < 4; turn++) {
      const wallet = s.wallet();
      s.give(wallet, '10');
      const one = terms(s, '6', dice.one([200, 3_600]));
      s.provider.calm = true;
      await look(1);
      expect((await door.take({ userId: USER, wallet, takes: [one] })).ok).toBe(true);
      s.provider.calm = false;
      all.push({ wallet, one });
      // The same number, with one end on the branch that is left and another on the one that stays.
      const ends = { pay: () => s.pay(wallet, one), cancel: () => s.cancel(wallet, one.nonce), nothing: () => s.network.blocks(1) };
      const [first, then] = dice.one([
        ['pay', 'cancel'],
        ['cancel', 'pay'],
        ['pay', 'nothing'],
        ['cancel', 'nothing'],
      ] as const);
      await ends[first]();
      await look(dice.whole(0, 3));
      await s.takeBack(dice.whole(2, 5));
      await ends[then]();
      await look(dice.whole(0, 3));
      for (let i = 0; i < 4; i++) {
        await s.network.pass(dice.one([10, 40]));
        await look(2);
        await nothingChangesAnyMore();
      }
    }
    s.provider.calm = true;
    await s.network.pass(200);
    await s.look();
    await nothingChangesAnyMore();
    for (const { wallet, one } of all) {
      const said = sure(await door.read({ userId: USER, wallet, key: one.key }));
      expect(said.why ?? said.state, one.key).toBe(truth(s, wallet, one));
      expect(10_000_000n - (said.fact ? toUnits(said.fact.amount) : 0n), one.key).toBe(s.usdc.units(hexOf(wallet)));
    }
  },
);

// Catches: an end for good that is read from a node on the other branch, where the same number ended the other way.
it.each(['paid', 'cancelled'] as const)(
  'a payment that was %s stays that, whatever a node on the other branch shows of it',
  async (really) => {
    const s = await world({
      mix: {
        nodes: [
          { name: 'fine', kind: 'fine' },
          { name: 'left', kind: 'left' },
        ],
      },
    });
    s.provider.aim = () => ({ node: 'fine' });
    const wallet = s.wallet();
    s.give(wallet, '10');
    const one = terms(s, '6');
    expect((await s.door('people-pay').take({ userId: USER, wallet, takes: [one] })).ok).toBe(true);
    const [pay, cancel] = [() => s.pay(wallet, one), () => s.cancel(wallet, one.nonce)];
    await (really === 'paid' ? cancel : pay)();
    await s.takeBack(1);
    await (really === 'paid' ? pay : cancel)();
    const read = () => s.door('people-pay').read({ userId: USER, wallet, key: one.key });
    const fromTheOther = new Set(['eth_getLogs', 'eth_getBlockByHash']);
    s.provider.aim = ({ method }) => ({ node: fromTheOther.has(method) ? 'left' : 'fine' });
    for (const seconds of [0, 20, 200]) {
      await s.network.pass(seconds);
      for (let round = 0; round < 3; round++) await s.running.watch.look().catch(() => null);
      expect(await read()).toMatchObject({ state: 'taken', why: null, fact: null });
    }
    s.provider.aim = () => ({ node: 'fine' });
    await s.look();
    expect(await read()).toMatchObject(
      really === 'paid' ? { state: 'final', fact: { amount: '6' } } : { state: 'released', why: 'stopped', fact: null },
    );
  },
);

// Catches: a dollar promised twice, because a node with an old block says that a payment for later hasn’t begun yet.
it('time never runs backwards, whichever node answers and whichever copy is asked', async () => {
  const s = await world({
    copies: 2,
    mix: {
      nodes: [
        { name: 'fine', kind: 'fine' },
        { name: 'late', kind: 'behind', blocks: 10 },
      ],
    },
  });
  const aim = (node: string): void => void (s.provider.aim = () => ({ node }));
  const wallet = s.wallet();
  s.give(wallet, '10');
  await s.network.pass(200);
  aim('fine');
  await s.look();
  const month = { ...terms(s, '8'), validFrom: new Date((s.network.seconds + 70) * 1_000).toISOString() };
  expect((await s.door('people-pay').take({ userId: USER, wallet, takes: [month] })).ok).toBe(true);
  await s.network.pass(14);
  expect(await s.door('get-paid').take({ userId: USER, wallet, takes: [terms(s, '8')] })).toEqual({ ok: false, code: 'money.not_enough' });
  aim('late');
  const { url } = sure(s.others[0]);
  // It counts what the late node says hasn't begun yet, and doesn't take that node's word for what is there.
  const said = s.door('get-paid', url).take({ userId: USER, wallet, takes: [terms(s, '8')] });
  await expect(said).rejects.toThrow(MoneyUnanswered);
  expect(await s.door('get-paid', url).purse({ userId: USER, wallet })).toMatchObject({ promised: '8', free: '2', later: [] });
});

// Catches: a payment that has left for good and is forgotten again, because many small ones came after it.
it('however many payments are final, a node that is behind them counts every one', async () => {
  const s = await world({
    mix: {
      nodes: [
        { name: 'fine', kind: 'fine' },
        { name: 'left', kind: 'left' },
      ],
    },
  });
  const aim = (node: string): void => void (s.provider.aim = () => ({ node }));
  aim('fine');
  const wallet = s.wallet();
  s.give(wallet, '100');
  const door = s.door('people-pay');
  const all = [terms(s, '80'), ...Array.from({ length: 25 }, () => terms(s, '0.01'))];
  for (const one of all) {
    expect((await door.take({ userId: USER, wallet, takes: [one] })).ok).toBe(true);
  }
  // The branch that is left has none of them.
  await s.network.replace({ blocks: 1, keep: 'none' });
  for (const one of all) await s.pay(wallet, one);
  await s.look();
  aim('left');
  const behind = await door.take({ userId: USER, wallet, takes: [terms(s, '50')] }).catch((err: unknown) => err);
  if (!(behind instanceof MoneyUnanswered)) expect(behind).toEqual({ ok: false, code: 'money.not_enough' });
  aim('fine');
  await s.network.pass(120);
  await s.look();
  aim('left');
  await expect(door.take({ userId: USER, wallet, takes: [terms(s, '50')] })).rejects.toThrow(MoneyUnanswered);
  aim('fine');
  expect(await door.purse({ userId: USER, wallet })).toMatchObject({ has: '19.75', promised: '0', free: '19.75' });
});

// Catches: a dollar promised twice, because the first payment became final while the second question waited for its turn.
it('what becomes final after a wallet was looked at still counts for whoever looked before', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const first = terms(s, '8');
  expect((await s.door('people-pay').take({ userId: USER, wallet, takes: [first] })).ok).toBe(true);
  const db = postgres(s.env.DATABASE_URL ?? '', { max: 2 });
  try {
    const turn = await db.reserve();
    await turn`SELECT pg_advisory_lock(hashtextextended(${`money:${wallet}`}, 0))`;
    const second = s.door('get-paid').take({ userId: USER, wallet, takes: [terms(s, '8')] });
    // It has read what the wallet has, and waits.
    const waits = () => db`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
    await until('it to wait for its turn', waits, { good: (rows) => rows.length === 1 });
    await s.pay(wallet, first);
    await s.network.pass(200);
    await s.look();
    expect(await s.door('people-pay').read({ userId: USER, wallet, key: first.key })).toMatchObject({ state: 'final' });
    await turn`SELECT pg_advisory_unlock(hashtextextended(${`money:${wallet}`}, 0))`;
    turn.release();
    expect(await second).toEqual({ ok: false, code: 'money.not_enough' });
  } finally {
    await db.end({ timeout: 1 });
  }
});

// Catches: a receipt that names a block which the network has left, because nobody looked whether it still stands.
it('a payment that comes again in another block is told as it stands now', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const [door, one] = [s.door('people-pay'), terms(s, '9')];
  expect((await door.take({ userId: USER, wallet, takes: [one] })).ok).toBe(true);
  const { watch } = s.running;
  await s.pay(wallet, one);
  const first = s.now;
  await watch.look();
  expect((await door.read({ userId: USER, wallet, key: one.key }))?.fact?.at).toBe(first);
  await s.takeBack(1);
  await s.network.blocks(3);
  await s.pay(wallet, one);
  const then = s.now;
  expect(then).not.toBe(first);
  await watch.look();
  expect(await door.read({ userId: USER, wallet, key: one.key })).toMatchObject({ state: 'arrived', fact: { at: then, amount: '9' } });
});

// Catches: a no for good, though there is enough, because the node answered the balance and the number in the middle of a new block.
it('a balance from after a payment beside its number from before it is no reason for a no', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const door = s.door('people-pay');
  expect((await door.take({ userId: USER, wallet, takes: [terms(s, '4')] })).ok).toBe(true);
  const { network } = s.running.app;
  const real = network.has;
  let looks = 0;
  network.has = async (...of) => (await real(...of)) - (looks++ === 0 ? toUnits('4') : 0n);
  expect((await door.take({ userId: USER, wallet, takes: [terms(s, '6')] })).ok).toBe(true);
  expect(looks).toBe(2);
  // What really isn't there gets its no all the same.
  expect(await door.take({ userId: USER, wallet, takes: [terms(s, '0.000001')] })).toEqual({ ok: false, code: 'money.not_enough' });
});

// Catches: money that stays laid aside after somebody switched their savings off, a run that is given up although it went, and one that hides that it did.
it('a savings run that nobody had yet is given up at once, and if it went after all that is what stands there', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  s.savings.allow(hexOf(wallet));
  const [userId, door] = [s.someone(), s.door('save')];
  const run = (): Terms => ({ ...terms(s, '8'), to: s.savings.address, what: { kind: 'saving', title: '', payee: null } });
  const [one, two, sent] = [run(), run(), run()];
  const letGo = ({ key }: Terms) => door.letGo({ userId, wallet, key });
  const free = async () => (await s.door('people-pay').purse({ userId, wallet })).free;
  expect((await door.take({ userId, wallet, takes: [one] })).ok).toBe(true);
  expect(await free()).toBe('2');
  expect(await s.door('save').letGo({ userId: s.someone(), wallet, key: one.key })).toBeNull();
  expect(await free()).toBe('2');
  for (let twice = 0; twice < 2; twice++) expect(await letGo(one)).toMatchObject({ state: 'released', why: 'let_go' });
  expect(await free()).toBe('10');
  expect((await s.payer(userId).open()).open).toEqual([]);
  // It is over for good, and its money goes to the next one.
  expect(await door.take({ userId, wallet, takes: [one] })).toEqual({ ok: false, code: 'money.over' });
  expect((await door.take({ userId, wallet, takes: [two] })).ok).toBe(true);
  await letGo(two);
  // Nobody should have sent this one. It went, so it says so, and nothing is free that isn't there.
  s.savings.put(wallet, two, toUnits('8'));
  await s.network.blocks(1);
  await s.look();
  expect(await door.read({ userId, wallet, key: two.key })).toMatchObject({ state: 'arrived', why: null, fact: { amount: '8' } });
  expect(await free()).toBe('2');
  // One that is in a block already isn't given up, also before anybody here has looked.
  s.give(wallet, '8');
  expect((await door.take({ userId, wallet, takes: [sent] })).ok).toBe(true);
  s.savings.put(wallet, sent, toUnits('8'));
  await s.network.blocks(1);
  expect((await letGo(sent))?.state).not.toBe('released');
  await s.pass(200);
  expect((await letGo(sent))?.state).toBe('final');
  // Nobody sees the network, so nobody can say that it didn't go.
  const last = run();
  s.give(wallet, '8');
  expect((await door.take({ userId, wallet, takes: [last] })).ok).toBe(true);
  s.see(false);
  await expect(letGo(last)).rejects.toThrow(MoneyUnanswered);
  s.see(true);
  expect(await door.read({ userId, wallet, key: last.key })).toMatchObject({ state: 'taken' });
});

// Catches: "there isn't enough" for somebody who was just paid, from a node that hasn't seen it yet.
it('a node that is behind can’t say that there isn’t enough', async () => {
  const s = await world();
  const wallet = s.wallet();
  const { network } = s.running.app;
  const [real, before] = [{ newest: network.newest, has: network.has }, await network.newest()];
  s.give(wallet, '10');
  await s.network.blocks(5);
  await s.look();
  let behind = 1;
  Object.assign(network, {
    newest: async () => (behind-- > 0 ? before : real.newest()),
    has: async (...[of, block]: Parameters<typeof real.has>) => (block.number <= before.number ? 0n : real.has(of, block)),
  });
  const door = s.door('people-pay');
  expect((await door.take({ userId: USER, wallet, takes: [terms(s, '6')] })).ok).toBe(true);
  // If every node is behind, nobody knows, and the same payment can still get its yes.
  behind = 100;
  const next = terms(s, '3');
  await expect(door.take({ userId: USER, wallet, takes: [next] })).rejects.toThrow(MoneyUnanswered);
  behind = 0;
  expect((await door.take({ userId: USER, wallet, takes: [next] })).ok).toBe(true);
  expect(await door.take({ userId: USER, wallet, takes: [terms(s, '3')] })).toEqual({ ok: false, code: 'money.not_enough' });
});

// Catches: somebody who reads "paid" of a payment that never went, after the network took back the block that called off the one before it.
it('a payment that was called off goes after all, and the one that took its money is never called paid', async () => {
  const s = await world();
  const wallet = s.wallet();
  s.give(wallet, '10');
  const userId = s.someone();
  const [first, second] = [terms(s, '9'), terms(s, '9', 600)];
  const door = s.door('people-pay');
  const states = async (): Promise<string[]> => {
    const [one, two] = await Promise.all([first, second].map(({ key }) => door.read({ userId, wallet, key })));
    return [sure(one).state, sure(two).state];
  };
  expect((await door.take({ userId, wallet, takes: [first] })).ok).toBe(true);
  await s.cancel(wallet, first.nonce);
  await s.look();
  // Its money is free at once, and not only when nothing can take that back.
  expect((await door.take({ userId, wallet, takes: [second] })).ok).toBe(true);
  await s.takeBack(1);
  await s.look();
  expect(await states()).toEqual(['taken', 'taken']);
  // More is promised than is there now, so nothing else gets a yes.
  expect(await door.take({ userId, wallet, takes: [terms(s, '1')] })).toEqual({ ok: false, code: 'money.not_enough' });
  await s.pay(wallet, first);
  await s.pay(wallet, second);
  await s.look();
  expect(await states()).toEqual(['arrived', 'taken']);
  await s.pass(200);
  expect(await states()).toEqual(['final', 'taken']);
  const left = await s.payer(userId).receipts();
  expect(left.filter(({ state }) => state === 'final' || state === 'arrived').map(({ amount }) => amount)).toEqual(['9']);
  await s.pass(700);
  expect(await states()).toEqual(['final', 'released']);
  expect((await s.payer(userId).open()).open).toEqual([]);
});

// Catches: a no that somebody acted on, and a yes to the same question that was on its way for longer.
it('the same question at two copies at once, with lines that are cut, has one answer for good', async () => {
  const s = await world({ copies: 2 });
  const { url } = sure(s.others[0]);
  for (let turn = 0; turn < 6; turn++) {
    const wallet = s.wallet();
    s.give(wallet, '5');
    const one = terms(s, '8');
    const ask = (at: string, patience?: number): Promise<TakeAnswer | null> =>
      s
        .door('people-pay', at, patience)
        .take({ userId: USER, wallet, takes: [one] })
        .catch(() => null);
    // One after the other, and some hang up in the middle of it. As soon as anybody has heard an answer, more money comes in.
    const asked = Array.from({ length: 8 }, async (_, i) => {
      // Each begins a few answers of the service later than the one before.
      for (let k = 0; k < i * 4; k++) await fetch(`${url}/health`);
      return ask(i % 2 === 0 ? s.url : url, i < 4 ? 5 + turn * 20 * i : undefined);
    });
    void Promise.any(asked.map(async (one) => sure(await one))).then(() => s.give(wallet, '10'));
    const said = (await Promise.all(asked)).filter((it) => it !== null);
    const last = sure(await ask(url));
    for (const it of said) expect(it.ok ? 'yes' : it.code).toBe(last.ok ? 'yes' : last.code);
    const purse = await s.door('get-paid').purse({ userId: USER, wallet });
    expect(purse.promised).toBe(last.ok ? '8' : '0');
  }
});

// Catches: a payment that stands as open for five minutes on a new network, or for everybody while the savings contract is new, because the last final block
// is older than a contract and one question about it stops the whole round.
it.each(['the dollars', 'the savings'] as const)(
  'sees at once what arrived, also while %s came after the last final block',
  async (what) => {
    const s = await world();
    const wallet = s.wallet();
    const [userId, door] = [s.someone(), s.door('people-pay')];
    const contract = what === 'the dollars' ? s.usdc : s.savings;
    contract.since = s.network.newest.number + (what === 'the dollars' ? 0 : 3);
    s.give(wallet, '10');
    const run: Terms = { ...terms(s, '3'), to: s.savings.address, what: { kind: 'saving', title: '', payee: null } };
    if (what === 'the savings') expect((await s.door('save').take({ userId, wallet, takes: [run] })).ok).toBe(true);
    const one = terms(s, '4');
    expect((await door.take({ userId, wallet, takes: [one] })).ok).toBe(true);
    await s.pay(wallet, one);
    await s.look();
    expect(await door.read({ userId, wallet, key: one.key })).toMatchObject({ state: 'arrived', fact: { amount: '4' } });
    if (what === 'the savings') {
      await s.network.blocks(3);
      s.savings.allow(hexOf(wallet));
      s.savings.put(wallet, run, toUnits('3'));
      await s.network.blocks(1);
      await s.look();
      expect(await s.door('save').read({ userId, wallet, key: run.key })).toMatchObject({ state: 'arrived', fact: { amount: '3' } });
    }
    await s.pass(200);
    expect(await door.read({ userId, wallet, key: one.key })).toMatchObject({ state: 'final' });
  },
);
