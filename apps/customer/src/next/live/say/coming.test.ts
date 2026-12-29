// @vitest-environment happy-dom
/**
 * A sentence that is typed before its reader is here. Read wrongly it sends an order nobody meant, and left alone it answers only at the next letter.
 * TEST markets, positions and money.
 */
import '../../ui/desk/no-owner-stacks.testkit.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { letSee } from '../../base/first-picture';
import { Command } from '../../base/command/index.ts';
import type { Account, Holding, Known, Live, Market, Plug, Position, Preview, Quote } from '../../plug';
import type { Asset, MarketsPart } from '../../plug/markets';
import { HouseIs, type House } from '../../ui/columns/kit.tsx';
import { useDeskReader } from '../../ui/desk/look-up';
import { Engine } from '../../ui/desk/core';
import { Risk } from '../../ui/first/risk.tsx';
import { formsOf } from '../../ui/glass/stage-ask';
import { createComing } from './coming';
import { seenNow, type SayDeps } from './seen-now';
import * as whole from './whole';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const NONE = { is: 'unknown', why: 'It could not be read.' } as const;
const UNREAD: Live<never> = { read: () => NONE, watch: () => () => undefined };
const market = (base: string, name: string): Market => ({
  id: `${base}-PERP`,
  base,
  quote: 'USDC',
  name,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 20,
  sizeStep: '0.0001',
  priceStep: () => '0.1',
  minValue: '10',
});
const MARKETS = [market('BTC', 'Bitcoin'), market('ETH', 'Ethereum')];
const QUOTES = { 'BTC-PERP': { mark: '45000', bid: '45000', ask: '45000' }, 'ETH-PERP': { mark: '1500', bid: '1500', ask: '1500' } };
const HELD = [
  partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '0.2',
    entry: '44000',
    leverage: '5',
    marginMode: 'cross',
    margin: '1800',
    mark: '45000',
    value: '9000',
    profit: '200',
    stop: null,
    target: null,
  }),
];
const quotes = { 'BTC-PERP': live(partial<Quote>(QUOTES['BTC-PERP'])), 'ETH-PERP': live(partial<Quote>(QUOTES['ETH-PERP'])) };
const ACCOUNT = live(partial<Account>({ equity: '10000', free: '10000', everything: '10000' }));
const asset = ({ base, name, id }: Market): Asset =>
  partial<Asset>({ id: base, symbol: base, name, group: 'crypto', main: id, markets: [id], own: null, future: id });

/** A page whose reader is still on its way. `arrive` and `fail` end the newest try, `tries` counts them, and `lessons` the same for what its model learned. */
function page(owns = true, learnt = true) {
  const tries: { arrive(): void; fail(): void }[] = [],
    lessons: typeof tries = [];
  let knows = learnt;
  const learn = () =>
    new Promise<void>((resolve, reject) =>
      lessons.push({ arrive: () => ((knows = true), resolve()), fail: () => reject(new Error('offline')) }),
    );
  const coming = createComing(
    () =>
      new Promise((resolve, reject) =>
        tries.push({ arrive: () => resolve({ ...whole, learn, knows: () => knows }), fail: () => reject(new Error('offline')) }),
      ),
  );
  const deps: SayDeps = {
    markets: live(MARKETS),
    quotes: live(QUOTES),
    account: live({ equity: '10000', free: '10000' }),
    positions: live(HELD),
    orders: live([]),
    holdings: live<readonly Holding[]>([]),
    watchlist: live([]),
    setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
    lastRisk: () => null,
  };
  const assets = MARKETS.map(asset);
  const at = () => partial<Preview>({ problems: [], size: '0.1', price: '45000' });
  const plugWith = (say: Plug['say'], read: typeof whole.readWait, markets: Plug['markets']): Plug =>
    partial<Plug>({
      mode: 'test',
      markets,
      positions: live(HELD),
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      watchlist: { ...live([]), set: () => undefined },
      quotes: live(partial({})),
      account: ACCOUNT,
      candles: () => UNREAD as never,
      who: live({ as: 'person', name: null, blocked: null }),
      quote: (id) => quotes[id as 'BTC-PERP'],
      book: () => live({ bids: [], asks: [] }),
      preview: at,
      daily: partial<MarketsPart>({
        assets: live(assets),
        asset: (id) => live(assets.find((a) => a.id === id)!),
        find: () => [],
        alerts: { ...UNREAD, ways: UNREAD, look: () => ({ way: 'up', away: '0.2', problem: null }) } as never,
        lists: UNREAD as never,
        inbox: UNREAD as never,
      }),
      say,
      waits: { ...live([]), look: (line, here) => read({ ...seenNow(deps)!, now: 1_000, at }, line, here) } as Plug['waits'] & object,
    });
  const plug = plugWith(coming.say(deps), coming.wait, coming.tells(live(MARKETS)));
  const straight = plugWith(whole.createSay(deps), whole.readWait, live(MARKETS));
  const boxOf = (one: Plug) => {
    const box = new Command(one, {
      here: () => 'BTC-PERP',
      open: () => undefined,
      review: () => undefined,
      ...(owns ? { owns: true } : {}),
    } as never);
    box.open();
    return box;
  };
  return { coming, tries, lessons, plug, straight, box: () => boxOf(plug), straightBox: () => boxOf(straight) };
}
/** Lets the promises of a load that ended run on. */
const settle = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};
const drafts = (box: Command) => box.read().rows.flatMap((r) => (r.thing.is === 'line' ? [r.thing.said.draft] : []));
const heads = (box: Command) => box.read().rows.map((r) => [r.id, r.title, r.off, !!r.gone]);
const COMES = 'Still getting ready to read this.';
const FAILED = 'A part of the app didn’t load, so this can’t be read yet. The next letter tries again.';
let stop = () => undefined as void;
afterEach(() => {
  stop();
  stop = () => undefined;
  document.body.replaceChildren();
});

const TRADES = [
  'long btc 20 stop 3%',
  'close half btc',
  'close btc',
  'btc stop 43000',
  'long eth 500, no wait, 300 stop 3%',
  'long btc fifty bucks stop 3%',
  'sell half of my btc',
  'flip btc',
];
it.each(TRADES)('reads "%s" as soon as the reader is there, without another letter', async (line) => {
  for (const owns of [true, false]) {
    const { tries, plug, box, straightBox } = page(owns);
    const [late, same] = [box(), straightBox()];
    late.type(line);
    same.type(line);
    expect(drafts(late).every((draft) => draft === null)).toBe(true);
    expect(plug.say(line, null)).toMatchObject({ draft: null, problems: [{ words: COMES, weight: 'stops' }], meant: null });
    expect(tries).toHaveLength(1);
    tries[0]!.arrive();
    await settle();
    expect(drafts(same)[0]).not.toBeNull();
    expect(drafts(late)).toEqual(drafts(same));
    expect(late.read().rows.find((r) => r.id === 'line')).toMatchObject({
      title: same.read().rows[0]!.title,
      off: same.read().rows[0]!.off,
    });
  }
});

// Catches: "Still getting ready to read this." under an order that is read and can be reviewed, until the next letter.
it.each(['buy 50 of btc', 'long btc 20 stop 3%', 'long btc fifty bucks stop 3%'])(
  'after an early Enter on "%s" says why nothing happened only until it is read',
  async (line) => {
    const { tries, box } = page();
    const late = box();
    late.type(line);
    const sentence = () => late.read().rows.find((r) => r.id === 'line');
    late.run(sentence());
    expect(late.read().hint).toBe(COMES);
    tries[0]!.arrive();
    await settle();
    expect(sentence()!.off).not.toBe(COMES);
    expect(late.read().hint).toBeNull();
  },
);

// Catches: the same line left beside the new reason when the reader didn't come.
it('after an early Enter doesn’t say that it is getting ready once the reader failed', async () => {
  const { tries, box } = page();
  const late = box();
  late.type('buy 50 of btc');
  late.run(late.read().rows[0]);
  tries[0]!.fail();
  await settle();
  expect(late.read()).toMatchObject({ hint: null, rows: [{ off: FAILED }] });
});

// Catches: "It isn't there any more" at the top over the form that asks which money is meant.
it('leaves no dead line where the reader takes the sentence for no trade', async () => {
  const { tries, box, straightBox } = page();
  const [late, same] = [box(), straightBox()];
  for (const one of [late, same]) one.type('buy 100 euros of bitcoin');
  tries[0]!.arrive();
  await settle();
  expect(heads(late)).toEqual(heads(same));
});

// Catches: a form that opens with 500 because the words that took it back weren't read yet, and a list that never hears that they were.
it.each([...TRADES, 'send 50 to alex', 'buy 500 of eth', 'buy 500 of eth, actually no'])(
  'opens no form for "%s" before, and the right one after',
  async (line) => {
    const { tries, plug, straight, box } = page();
    const late = box();
    late.type(line);
    const { rows } = late.read();
    expect(formsOf(plug, line)).toEqual([]);
    tries[0]!.arrive();
    await settle();
    expect(formsOf(plug, line)).toEqual(formsOf(straight, line));
    // Home, the phone and the desk work out what stands beside the list only when its rows are others.
    expect(late.read().rows).not.toBe(rows);
  },
);

const WAITING = [
  'if btc closes the hour below 44k, close half',
  'close half btc if it closes the hour below 44k',
  'when btc drops below 44k, close all',
];
it.each(WAITING)('never takes "%s" for a trade of now', async (line) => {
  const { tries, plug, box, straightBox } = page();
  const [late, same] = [box(), straightBox()];
  late.type(line);
  same.type(line);
  const waits = () => plug.waits!.look(line, 'BTC-PERP');
  expect(heads(late)).toEqual([['wait', line, COMES, false]]);
  expect([drafts(late), formsOf(plug, line), waits()?.ask]).toEqual([[], [], null]);
  tries[0]!.arrive();
  await settle();
  expect([drafts(late), waits()?.ask?.line]).toEqual([[], line]);
  expect(heads(late)[0]).toEqual(heads(same)[0]);
  expect(late.read().rows[0]!.off).toBeNull();
});

it('says that the reader didn’t come, and asks for it again at the next letter and not before', async () => {
  const { coming, tries, box } = page();
  stop = coming.start();
  const late = box();
  const letter = (text: string) => {
    window.dispatchEvent(new Event('input'));
    late.type(text);
  };
  letter('long btc 20 stop 3');
  tries[0]!.fail();
  await settle();
  expect(heads(late)).toEqual([['line', 'long btc 20 stop 3', FAILED, false]]);
  await settle();
  expect(tries).toHaveLength(1);
  letter('long btc 20 stop 3%');
  expect(tries).toHaveLength(2);
  tries[1]!.arrive();
  await settle();
  expect(drafts(late)[0]).toMatchObject({ do: 'open', market: 'BTC-PERP', side: 'long' });
  letter('long btc 20 stop 4%');
  expect(tries).toHaveLength(2);
});

// Catches: a sentence read by the rules alone while the model's file is on its way, which now and then is another order than the one that was said.
it('reads a typed line without the model, and a sentence only with it', async () => {
  const { coming, tries, lessons, box } = page(true, false);
  stop = coming.start();
  const late = box(),
    // One word in it is new to the reader that accounts for each one, so the model has to help.
    said = 'put 200 bucks on eth going up with a stop at 1455 forever';
  late.type('long btc 20 stop 3%');
  tries[0]!.arrive();
  await settle();
  expect([drafts(late)[0]?.do, lessons.length]).toEqual(['open', 0]);
  // Every word of this one is known, so it is read at once and nothing is fetched for it.
  late.type('put 200 bucks on eth going up with a stop at 1455');
  expect([drafts(late)[0]?.do, lessons.length]).toEqual(['open', 0]);
  late.type(said);
  expect([heads(late), lessons.length]).toEqual([[['line', said, COMES, false]], 1]);
  lessons[0]!.fail();
  await settle();
  expect([heads(late), lessons.length]).toEqual([[['line', said, FAILED, false]], 1]);
  window.dispatchEvent(new Event('input'));
  lessons[1]!.arrive();
  await settle();
  expect(drafts(late)).toMatchObject([{ do: 'open', market: 'ETH-PERP', side: 'long', stop: '1455' }]);
});

// Catches: a list that is read again because the reader failed asks for it again, fails again, and never stops.
it('is asked for once by a page that shows an example, also when it fails', async () => {
  const { coming, tries, plug } = page();
  const trades = coming.firstBy(live<readonly Position[]>([]), (now) => 'value' in now && now.value.length === 0);
  const again = vi.fn(() => {
    trades.read();
    plug.say!('long eth 100 stop 3%', null);
  });
  plug.markets.watch(again);
  expect(tries).toHaveLength(0);
  again();
  tries[0]!.fail();
  await settle();
  expect([tries.length, again.mock.calls.length]).toEqual([1, 2]);
  stop = coming.start();
  window.dispatchEvent(new Event('keydown'));
  expect(tries).toHaveLength(2);
});

it('comes at the first touch, and by itself once the page rests, and tells nobody who didn’t ask', async () => {
  const touched = page();
  stop = touched.coming.start();
  expect(touched.tries).toHaveLength(0);
  window.dispatchEvent(new Event('pointerdown'));
  expect(touched.tries).toHaveLength(1);
  const told = vi.fn(),
    before = touched.plug.markets.read();
  touched.plug.markets.watch(told);
  touched.tries[0]!.arrive();
  await settle();
  expect([told.mock.calls.length, touched.plug.markets.read() === before]).toEqual([0, true]);
  stop();
  vi.useFakeTimers();
  const rests = page();
  stop = rests.coming.start();
  letSee();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(rests.tries).toHaveLength(1);
  vi.useRealTimers();
});

it('works out the example that a newcomer sees without a letter, and the desk’s own reader hears too', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { tries, plug } = page();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  let desk: Plug | null = null;
  const Desk = () => ((desk = useDeskReader().reader), null);
  await act(async () =>
    root.render([
      createElement(HouseIs, { key: 'home', value: partial<House>({ plug }) }, createElement(Risk, { first: 'ETH' })),
      createElement(Engine, { key: 'desk', value: plug } as never, createElement(Desk)),
    ]),
  );
  const box = new Command(desk!, { here: () => 'BTC-PERP', open: () => undefined, review: () => undefined } as never);
  box.open();
  box.type('close btc');
  expect(document.querySelector('.ft-figures')?.textContent).toMatch(/^Size–/);
  await act(async () => {
    tries[0]!.arrive();
    await settle();
  });
  expect(document.querySelector('.ft-figures')?.textContent).toMatch(/^Size0\.1 ETH/);
  expect(document.querySelector('[role=status]')?.textContent).toBe('');
  expect(drafts(box)[0]).toMatchObject({ do: 'close', market: 'BTC-PERP' });
  await act(async () => root.unmount());
});
