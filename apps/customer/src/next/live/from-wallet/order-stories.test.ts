/**
 * Stories of orders and payments from a wallet that nobody wrote down: an answer that gets lost, a block that is taken back, a transaction that is turned down,
 * two tabs and a phone, a page that is loaded anew, a sign-out, a fee that rises, and a wallet that does something by itself, all at any moment. Everything
 * goes through the app's own code down to what a made wallet signs. Whatever happens: what was pressed once is there once at the most, nobody hears that
 * nothing was ordered or sent while it is or still can be, a payment that went out never stands there as money in the wallet, no order that is only signed
 * leaves beside something that waits, and afterwards everybody can order again. `order-stories.testkit.ts` judges that from the outside.
 *   SEED=7 STORIES=5000 vitest run order-stories
 *   WALLET=made (or brought, or test: the one our side keeps on the test networks) plays them all with that wallet, TELL=<file> writes down what happened, OUT=<file> each verdict in a line.
 * A story that fails is told again with everything left out that it doesn't need. SHORT=0 leaves that away.
 */
import { appendFileSync } from 'node:fs';
import { setImmediate as breathes } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { storySeeds } from '../../../../../../tooling/vitest/seeds.mjs';
import {
  ASKS,
  clockOf,
  hookup,
  judgeOf,
  storyOf,
  turn,
  worldOf,
  type Does,
  type Fault,
  type Load,
  type Sender,
  type Story,
  type Wallet,
} from './order-stories.testkit';

vi.mock('../services', async () => (await import('./order-stories.testkit')).hookup.services);
vi.mock('../wallet', async () => ({ sign: (await import('./order-stories.testkit')).hookup.sign }));
vi.mock('../../../features/protocol/plain', async (original) => ({
  ...(await original<typeof import('../../../features/protocol/plain')>()),
  createEmbeddedWalletApi: () => hookup.ways(),
  embeddedWalletClient: () => hookup.client(),
}));

const START = Date.parse('2027-01-02T09:30:00.000Z');
const STORIES = Number(process.env['STORIES'] ?? 300);
const SEEDS = storySeeds({
  count: STORIES,
  // These once found something, on the first versions of what they play.
  failed: [205_092, 210_658, 221_667, 225_096, 554_084, 566_933, 627_691, 1_403_098, 1_407_610, 548_362_360, 871_548_983, 935_979_898],
  about: [
    'apps/customer/src/next/live/from-wallet',
    'apps/customer/src/next/live/moves/sending',
    'apps/customer/src/features/protocol/embedded-wallet',
  ],
  from: process.env['SEED'],
});
const ONLY = process.env['WALLET'] as Wallet | undefined;

let load: Load;
const senders: Sender[] = [];
/** Pages of stories that are over, whose sender isn't at anything any more. */
const WALLET_CODE = '../../../features/protocol/embedded-wallet/';
const REAL = process.env['SERVICE'] === 'real';
const freshSender = async (): Promise<Sender> => {
  vi.resetModules();
  // The TEST wallet has a client of its own, also where nobody can send from the wallet that opens with a passkey yet.
  if (ONLY === 'test' && !REAL) return { walletOf: () => undefined } as never;
  const { sendAsOwner, nextNumber, stillOut, whatBecame } = await vi.importActual<
    typeof import('../../../features/protocol/embedded-wallet/owner-transaction')
  >(`${WALLET_CODE}owner-transaction`);
  const { walletOf } = await vi.importActual<typeof import('../../../features/protocol/embedded-wallet/leaving')>(`${WALLET_CODE}leaving`);
  return { sendAsOwner, nextNumber, stillOut, whatBecame, walletOf };
};

beforeAll(async () => {
  const [{ createFromWallet }, pay, { createSending }] = await Promise.all([
    import('./index'),
    import('../moves/sending/pay'),
    import('../moves/sending/send'),
  ]);
  // Whatever loads the sender gets the one of the page that is at it.
  if (REAL)
    vi.doMock(`${WALLET_CODE}owner-transaction`, () => {
      const its =
        (name: string) =>
        (...asked: unknown[]): unknown =>
          Reflect.get(turn.getStore()!.sender, name)(...asked);
      return Object.fromEntries(['sendAsOwner', 'nextNumber', 'stillOut', 'whatBecame'].map((name) => [name, its(name)]));
    });
  const ways = ONLY === 'test' && !REAL ? null : await import(`${WALLET_CODE}wallet-door`);
  const service = Object.values(import.meta.glob('../../../../../../services/svc-protocol/src/embedded-wallet/real-wallet.testkit.ts'));
  const kit = REAL ? ((await service[0]!()) as { realWallets: never }) : null;
  const real = kit && { wallets: kit.realWallets, door: (ways as { walletDoor: never }).walletDoor };
  const { createTestWalletProvider } = (await import('../../../../../../tooling/scripts/local-test-wallet-provider.mjs')) as {
    createTestWalletProvider: never;
  };
  // It has a file of its own since a while.
  const either = import.meta.glob('../../../features/protocol/embedded-wallet/{test-provider-client,provider-client}.ts');
  const all = Object.assign({}, ...(await Promise.all(Object.values(either).map((one) => one())))) as { testProviderClient: unknown };
  const { testProviderClient } = all;
  const rule = Object.values(import.meta.glob('../../../../../../services/svc-protocol/src/embedded-wallet/while-paused.ts'));
  const [paused] = (await Promise.all(rule.map((one) => one()))) as { whilePaused: never }[];
  const test = { provider: createTestWalletProvider, client: testProviderClient as never, paused: paused?.whilePaused ?? null };
  load = { create: createFromWallet, pay, pays: createSending, test, real, sender: async () => senders.pop() ?? freshSender() };
});
afterAll(() => void vi.useRealTimers());

interface Told {
  readonly faults: readonly Fault[];
  readonly log: readonly string[];
  readonly ordered: number;
}
async function plays(story: Story): Promise<Told> {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  const clock = clockOf(START, (now) => void vi.setSystemTime(now));
  const log: string[] = [];
  const world = worldOf(story, clock, load, (words) => void log.push(`${((clock.now() - START) / 1000).toFixed(1).padStart(8)}  ${words}`));
  const stops = new Map<number, () => void>();
  let timers = 0;
  vi.stubGlobal('setTimeout', (does: () => void, ms = 0) => {
    stops.set((timers += 1), clock.later(ms, does));
    return timers;
  });
  vi.stubGlobal('clearTimeout', (id: number) => stops.get(id)?.());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => turn.getStore()!.device.kept.get(key) ?? null,
    setItem: (key: string, value: string) => void turn.getStore()!.device.kept.set(key, value),
    removeItem: (key: string) => void turn.getStore()!.device.kept.delete(key),
  });
  vi.stubGlobal('navigator', {
    get locks() {
      return turn.getStore()?.device.locks;
    },
  });
  const { judge, tabs } = world;
  try {
    await world.begins();
    for (const { after, ...move } of story.moves) {
      await clock.runs(after);
      await world.plays(move);
      await clock.runs(0);
      for (const page of tabs) judge.sees(page);
    }
    // Nothing goes wrong any more, and whatever can still arrive does.
    await clock.runs(20_000);
    world.calms();
    for (let n = 0; n < 5; n += 1) {
      await clock.runs(60_000);
      for (const page of tabs) judge.sees(page);
    }
    await clock.runs(11 * 60_000);
    judge.ends();
    // Whoever wants to order something now can.
    for (const page of [tabs[0]!, tabs[2]!]) {
      type Said = { readonly ok: boolean; readonly words: string; readonly code?: string };
      let last: Said | null = null;
      for (let n = 0; n < 6 && !(last?.ok && !last.words); n += 1) {
        const said: Said[] = [];
        void world.orders(page, ASKS[2]!, true).then((one) => void said.push(one ?? { ok: false, words: 'no answer' }));
        for (let k = 0; k < 40 && said.length === 0; k += 1) {
          await clock.runs(15_000);
          // What this machine itself is still at isn't the page's doing.
          for (let turns = 0; k > 20 && turns < 200; turns += 1) await breathes();
        }
        last = said[0] ?? null;
        // They are sent to what is still open there. If that doesn't get them further, anything else that they send takes its place.
        const tab = page === tabs[0] ? 0 : 2;
        const goes = async (move: Does): Promise<void> => {
          await world.plays(move);
          await clock.runs(45_000);
          for (let k = 0; k < 40 && page.run; k += 1) await clock.runs(15_000);
        };
        if (!last?.ok) for (const which of [0, 1]) await goes({ does: 'go on', tab, which });
        if (!last?.ok && n > 0) await goes({ does: 'pay', tab, amount: n % 2 === 1 ? '20' : String(20 + n) });
        await clock.runs(20_000);
      }
      if (!(last?.ok && !last.words))
        judge.wrong('locked out', `${page.name} can’t order any more: ${last?.code ?? ''} ${last?.words ?? 'no answer'}`);
    }
    judge.ends();
  } catch (error) {
    judge.wrong('threw', String((error as Error).stack).slice(0, 600));
  } finally {
    world.ends();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
  return { faults: judge.faults, log, ordered: judge.owns.size };
}
/** The same story with everything left out that this kind of fault doesn't need. */
async function shortest(story: Story, kind: string): Promise<Story> {
  let [now, budget] = [story, 90];
  const isStill = async (one: Story): Promise<boolean> => (budget -= 1) >= 0 && (await plays(one)).faults.some((x) => x.kind === kind);
  for (let size = Math.ceil(now.moves.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2))
    for (let at = now.moves.length - size; at >= 0; at -= size) {
      const cut = now.moves.slice(at, at + size);
      const after = now.moves[at + size];
      // The time that went by stays.
      const rest = after
        ? [{ ...after, after: after.after + cut.reduce((n, x) => n + x.after, 0) }, ...now.moves.slice(at + size + 1)]
        : [];
      const less = { ...now, moves: [...now.moves.slice(0, at), ...rest] };
      if (await isStill(less)) now = less;
    }
  return now;
}

describe(`${SEEDS.length} random stories of orders from a wallet, the last from seed ${SEEDS.at(-STORIES)}`, () => {
  // Catches: one press that is there twice, "nothing was ordered" about something that is or can still arrive, an order beside one that waits, a person who is locked out.
  it('order once what was pressed once, and tell the truth about it', { timeout: 120_000 + SEEDS.length * 1_000 }, async () => {
    const found = new Map<string, { seed: number; words: string }[]>();
    const began = performance.now();
    let ordered = 0;
    const met = new Map(
      ['(turned down)', 'no response yet', 'next.on_its_way', 'our service takes', 'hears of press', 'the wallet sends'].map((x) => [x, 0]),
    );
    for (const seed of SEEDS) {
      const story = storyOf(seed, ONLY);
      const { faults, log, ordered: n } = await plays(story);
      ordered += n;
      const text = log.join('\n').toLowerCase();
      for (const [what, was] of met) if (text.includes(what)) met.set(what, was + 1);
      if (process.env['TELL'])
        appendFileSync(
          process.env['TELL'],
          `story ${seed}, ${story.wallet}, ${story.had}: ${JSON.stringify(story.moves)}\n${log.join('\n')}\n`,
        );
      if (process.env['OUT']) appendFileSync(process.env['OUT'], `${JSON.stringify({ seed, wallet: story.wallet, faults })}\n`);
      for (const { kind, words } of faults)
        if (found.get(kind)?.at(-1)?.seed !== seed) found.set(kind, [...(found.get(kind) ?? []), { seed, words }]);
    }
    const about = `${SEEDS.length} stories, ${ordered} orders, ${Math.round((performance.now() - began) / SEEDS.length)} ms each`;
    if (process.env['TELL']) appendFileSync(process.env['TELL'], `${about}\n`);
    if (found.size === 0) {
      // Stories in which nothing goes wrong would prove nothing.
      if (SEEDS.length >= 200 && !ONLY) for (const [what, n] of met) expect(n, what).toBeGreaterThan(0);
      return;
    }
    const all: string[] = [];
    for (const [kind, those] of found) {
      all.push(
        `${kind}: ${those.length} stories, ${those
          .slice(0, 12)
          .map((one) => one.seed)
          .join(' ')}`,
      );
      if (process.env['SHORT'] === '0') continue;
      const story = await shortest(storyOf(those[0]!.seed, ONLY), kind);
      const { log, faults } = await plays(story);
      all.push(
        ...faults.map((one) => `  ${one.kind}: ${one.words}`),
        `  story ${story.seed}, ${story.wallet}: ${JSON.stringify(story.moves)}`,
        ...log.map((x) => `    ${x}`),
      );
    }
    expect.fail(`${about}\n${all.join('\n')}`);
  });
  // Catches: an excuse for two equal payments that also covers somebody who pays again because a page calls the first one lost.
  it.each([
    ['ordered the same twice, and it is lost afterwards', [30_000, 500], []],
    ['ordered the same twice, and it was lost in between, which no page had said', [500, 20_000], []],
    ['paid again because the page no longer knew of the first', [500, 2 * 3_600_000], ['twice, by a number of its own']],
  ] as const)('they %s', async (_, [lost, again], kinds) => {
    const isLostFirst = lost < again;
    const forgets = { does: 'the network forgets', after: isLostFirst ? lost + 25_000 : 500 } as const;
    const pays = { does: 'pay', tab: 0, amount: '30', after: isLostFirst ? again : 30_000 } as const;
    const story: Story = {
      seed: 1,
      wallet: 'brought',
      had: 0,
      moves: [
        { does: 'no blocks', for: 9_000_000, after: 100 },
        { does: 'pay', tab: 0, amount: '20', after: 300 },
        { does: 'pay', tab: 0, amount: '30', after: 30_000 },
        ...(isLostFirst ? [forgets, pays] : [pays, forgets]),
        { does: 'what it forgot comes back', after: 40_000 },
        { does: 'a block', after: 3_000 },
      ],
    };
    const { faults, log } = await plays(story);
    expect([...new Set(faults.map(({ kind }) => kind))], log.join('\n')).toEqual(kinds);
    expect(log.filter((x) => /wallet sends/.test(x)).length, log.join('\n')).toBeGreaterThanOrEqual(3);
  });
  // Catches: a made network that takes one order twice, which CoW's contract doesn't, and a page that calls the order lost because its second transaction failed.
  it('the wallet gives the same order another number after a lost answer, and the second transaction fails', async () => {
    const story: Story = {
      seed: 935_979_898,
      wallet: 'brought',
      had: 0,
      moves: [
        { does: 'order', tab: 0, what: 2, anyway: true, after: 100 },
        { does: 'no blocks', for: 900_000, after: 27_414 },
        { does: 'a block', after: 93_320 },
        { does: 'go on', tab: 0, which: 0, after: 770 },
        { does: 'the wallet', how: 'loses the answer', for: 20_000, after: 2_439 },
        { does: 'the network forgets', after: 23_942 },
        { does: 'the wallet', how: 'takes its own number', for: 120_000, after: 3_182 },
        { does: 'go on', tab: 1, which: 0, after: 15_774 },
        { does: 'what it forgot comes back', after: 15_242 },
      ],
    };
    const { faults, log } = await plays(story);
    expect(faults, log.join('\n')).toEqual([]);
    expect(log.filter((x) => /is placed already/.test(x)).length, log.join('\n')).toBe(1);
  });
  // Catches: a made service that lets the phone go on, under a new order, with one that is still open in the laptop's wallet. The real one (`begun.ts`) doesn't.
  it('the phone goes on with an order that is open in the wallet of the laptop, and no second one goes out', async () => {
    const story: Story = {
      seed: 7,
      wallet: 'brought',
      had: 0,
      moves: [
        { does: 'order', tab: 0, what: 2, anyway: true, after: 100 },
        { does: 'no blocks', for: 900_000, after: 27_414 },
        { does: 'a block', after: 93_320 },
        { does: 'the wallet', how: 'loses the answer', for: 20_000, after: 3_355 },
        { does: 'the network forgets', after: 21_428 },
        { does: 'the wallet', how: 'takes its own number', for: 120_000, after: 3_182 },
        { does: 'go on', tab: 2, which: 0, after: 35_478 },
        { does: 'what it forgot comes back', after: 23_725 },
      ],
    };
    const { faults, log } = await plays(story);
    expect(faults, log.join('\n')).toEqual([]);
    // The laptop's own came back and is in, and the phone was not even offered to go on with it.
    expect(log.filter((x) => /1 of them/.test(x)).length, log.join('\n')).toBe(1);
    expect(
      log.filter((x) => /the phone: go on with press 1/.test(x)),
      log.join('\n'),
    ).toEqual([]);
  });
  // Catches: an excuse for a permission that another device had sent too, which also covers an order, or a permission that isn't in.
  it.each([
    ['the phone’s permission for the same press is in', { data: '0x095ea7b3', press: 0, isIn: true }, 'ordered', 0],
    ['so it is, and the page speaks of everything that it sent', { data: '0x095ea7b3', press: 0, isIn: true }, 'sent', 1],
    ['the phone’s permission still waits', { data: '0x095ea7b3', press: 0, isIn: false }, 'ordered', 1],
    ['the permission that is in belongs to another press', { data: '0x095ea7b3', press: 1, isIn: true }, 'ordered', 1],
    ['the order itself waits, and the phone’s is in', { data: 'the order', press: 0, isIn: true }, 'ordered', 1],
  ] as const)('a page that says it did nothing more while its transaction waits: %s', (_, { data, press, isIn }, what, wrongs) => {
    const [mined, waiting] = [new Map<string, string>(), new Map([['0xlaptop', '']])];
    const chain = { mined, waiting, ever: new Set(['0xlaptop', '0xphone']) };
    const judge = judgeOf(chain as never, { now: () => 1 } as never, () => {}, false);
    judge.drafts.set('0xid', { rule: 'the order' });
    const presses = [judge.press(ASKS[3]!), judge.press(ASKS[3]!)];
    const pageOf = (name: string, which: number) => {
      const page = { name, device: {}, user: { read: () => 'sam' }, run: null as unknown };
      page.run = judge.run(page as never, presses[which]!);
      return page as never as Parameters<typeof judge.run>[0];
    };
    const [laptop, phone] = [pageOf('laptop', 0), pageOf('phone', press)];
    judge.goesOut(laptop, { hash: '0xlaptop', nonce: 1, data });
    judge.goesOut(phone, { hash: '0xphone', nonce: 0, data });
    for (const hash of ['0xlaptop', '0xphone']) judge.got(hash);
    (isIn ? mined : waiting).set('0xphone', '');
    judge.counts();
    judge.hears(laptop.run!, { ok: false, code: 'next.put_away', words: `You went on with this, so this page ${what} nothing more.` });
    expect(judge.faults.map(({ kind }) => kind)).toEqual(Array(wrongs).fill('told nothing'));
  });
});
