/** Command rows, negation safety, and throw resilience in Command.list() / refresh() / tick() / repeat(). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Account,
  Danger,
  Dec,
  Draft,
  Exit,
  Holding,
  Known,
  Live,
  Market,
  Order,
  OverTime,
  Plug,
  Position,
  Quote,
  Reviewed,
  Said,
  Spread,
  Trade,
} from '../../plug.ts';
import type { CopyNow, Found } from '../../plug/copy.ts';
import type { Activity, ActivityAsk, Sums } from '../../plug/money.ts';
import type { Devices, Keys, Me, Security, Standing, Trader } from '../../plug/person.ts';
import type { PromiseNow } from '../../plug/promise.ts';
import type { Rules } from '../../plug/rest.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { cents } from '../safe-short.ts';
import { answerQuestion, questionOf, sentence, type QuestionFacts } from './questions.ts';
import { actsOf, missing, type Seen, type Row } from './rows.ts';
import { Command, UNSEEN } from './command.ts';
import { asksUp } from '../open-pages.ts';

/** What changed by itself is read all at once right after it, before the browser draws: nobody sees or presses anything in between. */
const drawn = (): Promise<void> => Promise.resolve();

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const ETH = partial<Market>({
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'perp',
  group: 'crypto',
  open: true,
  sizeStep: '0.01',
  priceStep: () => '0.1',
});
const ethPos = partial<Position>({
  market: 'ETH-PERP',
  side: 'long',
  leverage: '2',
  value: '1500',
  profit: '10',
  size: '1',
  entry: '1500',
  mark: '1500',
  stop: partial<Exit>({ orderId: 's1', trigger: '1400', result: null, open: null }),
  target: partial<Exit>({ orderId: 't1', trigger: '1700', result: null, open: null }),
  guardsRead: 'known',
});

const basePlug = (more: Partial<Plug> = {}): Plug =>
  partial<Plug>({
    mode: 'test',
    markets: live([ETH]),
    positions: live([ethPos]),
    holdings: live([]),
    orders: live([]),
    dangers: live([]),
    money: partial<NonNullable<Plug['money']>>({
      gaps: live([]),
      moves: live([]),
      places: live([]),
      ways: live([]),
      people: live([]),
      statements: live([]),
      mayLeave: live('0'),
    }),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    account: live(partial<Account>({ equity: '10000000' })),
    who: live({ as: 'person', name: null, blocked: null }),
    quote: () => live(partial<Quote>({ mark: '1500' })),
    book: () => live({ bids: [], asks: [] }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    ...more,
  });

afterEach(() => vi.unstubAllGlobals());

function answer(line: string, more: Partial<Plug>) {
  const box = new Command(basePlug(more), { here: () => ETH.id, open: () => undefined });
  box.open();
  box.type(line);
  return box.read().rows.find((r) => r.id === 'answer');
}

/** Somebody who holds nothing, with the account's own answers switched on: they come before every page. */
const nothingHeld = (line: string) => {
  const plug = basePlug({
    positions: live([]),
    orders: live([]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
  box.open(line);
  const [first] = box.read().rows;
  box.close();
  return first;
};

// Catches: "is it down" answered with what they won or lost this week, while they want to know whether our servers run.
it.each(['is it down', 'is the app down?', 'is everything working', 'server status', 'status', 'are there any outages'])(
  '%s leads to the status page',
  (line) => expect(nothingHeld(line)?.id).toBe('place:status'),
);
// Catches: the security page's own title answered with "You have no open trades", and a question about a trade sent to that page.
it.each(['what protects my money', 'What protects my money?'])('%s leads to the security page', (line) =>
  expect(nothingHeld(line)?.id).toBe('place:security-page'),
);
it.each(['what protects my trades', 'is my money protected', 'is my trade protected'])('%s is still answered from what they hold', (line) =>
  expect(nothingHeld(line)?.title).toMatch(/no open trades/),
);
it('still answers what an account or a coin is down', () => {
  for (const line of ['how much am i down this week', 'am i down today']) expect(asksUp(line)).toBe(false);
  expect(asksUp('is btc down')).toBe(false);
});

// Catches: reporting no position, or no change in a fall, before the list has been read.
it.each(['eth profit', 'eth to entry', 'what if everything falls 10%', 'what if eth falls 10%'])(
  '%s needs a current list before claiming nothing is open',
  (line) => {
    for (const read of [
      { is: 'loading' },
      { is: 'unknown', why: 'offline' },
      { is: 'old', value: [], at: 1 },
      { is: 'old', value: [ethPos], at: 1 },
    ] as const) {
      const row = answer(line, { positions: { ...live([]), read: () => read } });
      if (line === 'eth profit' && read.is === 'old' && read.value.length) {
        expect(row?.title).toContain('10');
        expect(row?.note).toMatch(/position .* old/);
      } else expect(row?.title).toMatch(/checking|can’t be read/i);
      expect(row?.note).not.toMatch(/no .*position|nothing would change/i);
      expect(row?.acts?.some((a) => a.id === 'copy')).toBe(false);
    }
  },
);
it('distinguishes no position from an unlisted market and keeps the amount of a known position', () => {
  const fall = 'what if everything falls 10%';
  expect(answer(fall, { positions: live([]) })?.note).toMatch(/no open position/i);
  const waiting = answer(fall, { positions: live([]), holdings: { ...live([]), read: () => ({ is: 'loading' }) } });
  expect(waiting?.title).toMatch(/own can’t be read/);
  expect(waiting?.acts?.some((a) => a.id === 'copy')).toBe(false);
  expect(answer(fall, { positions: live([ethPos, { ...ethPos, market: 'UNLISTED-PERP' }]) })?.title).toMatch(/not all your markets/i);
  expect(answer('eth profit', { positions: live([]) })?.title).toMatch(/no ETH position/i);
  expect(answer('eth profit', {})?.acts?.find((a) => a.id === 'copy')?.do).toEqual({ to: 'copy', text: '10' });
});
// Catches: a forced-close price of before, with an age that stands still for as long as nothing arrives.
it('says no liquidation price from a list of before', () => {
  const near = { ...ethPos, liquidation: '1234.5', room: '0.177' };
  expect(answer('eth liquidation', { positions: live([near]) })?.title).toContain('1,234.5');
  const row = answer('eth liquidation', { positions: { ...live([]), read: () => ({ is: 'old', value: [near], at: 1 }) } });
  expect(row?.title).toBe('Your ETH liquidation price can’t be confirmed');
  expect(JSON.stringify(row)).not.toMatch(/1,?234\.5/);
});
// Catches: "No. ETH has no stop loss; … would cost $300" while the trades are of before: Home's line has no word for that and always looks like new, so
// the loss of then stood as today's answer, with its button.
it.each(['positions', 'orders', 'dangers'] as const)('takes no loss from Home’s line while the %s are of before', (part) => {
  const bare = { ...ethPos, stop: null },
    fix = { do: 'protect', market: ETH.id, stop: '1455', target: 'keep' } as const,
    words = 'Your ETH trade has no stop loss; this year’s worst drop would cost $300. Want one?',
    line = { id: 'leave:ETH-PERP', moment: 'leave', words, button: 'Set stop loss', press: fix, stake: '300', until: null, market: ETH.id },
    feeds = { positions: [bare], orders: [], dangers: [{ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix }] };
  let is: 'known' | 'old' = 'known';
  const plug = basePlug({
    ...Object.fromEntries(Object.entries(feeds).map(([k, value]) => [k, live(value)])),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(line as never) }),
    [part]: { ...live([]), read: () => ({ is, value: feeds[part], at: 0 }) },
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
  for (const question of ['Am I safe?', 'Can I sleep?', 'Which trade needs attention?']) {
    is = 'known';
    box.open(question);
    const shown = box.read().rows[0]!;
    expect(shown.title, question).toContain('$300');
    is = 'old';
    expect(box.turned(shown), question).toBe(true);
    const now = box.read().rows[0]!;
    expect([now.title, now.acts], question).toEqual(['Your current risk can’t be confirmed.', []]);
    expect(JSON.stringify(now.picture ?? null), question).not.toContain('300');
    box.close();
  }
});
// Catches: the profit from a second forecast pasted over the account total of the first.
it('reads one forecast for the amount and the total, and none on an old account', () => {
  const whatIf = vi.fn(() => ({
    equity: '1100',
    openProfit: '100',
    free: '500',
    positions: [{ market: ETH.id, profit: '100', ends: null }],
  }));
  const value = partial<Account>({ equity: '1000' });
  const line = 'eth at 1600';
  const stale = answer(line, { account: { ...live(value), read: () => ({ is: 'old', value, at: 0 }) }, whatIf });
  expect(stale?.title).toMatch(/can’t be read/);
  expect(whatIf).not.toHaveBeenCalled();
  const row = answer(line, { account: live(value), whatIf });
  expect(whatIf).toHaveBeenCalledTimes(1);
  expect(row?.title).toMatch(/100.*ETH long/);
  expect(row?.note?.replaceAll(',', '')).toContain('1100');
  expect(row?.acts?.find((a) => a.id === 'copy')?.do).toEqual({ to: 'copy', text: '100' });
});

// Catches: the spread staying unknown until the next keystroke, or that keystroke copying a figure nobody saw.
it('shows a late spread immediately but waits for a deliberate press before copying it', async () => {
  let now = 1000,
    quote = partial<Quote>({ mark: '1500' });
  const listeners = new Set<() => void>(),
    open = vi.fn(),
    copy = vi.fn(),
    plug = basePlug({
      quote: () => ({
        read: () => ({ is: 'known', value: quote, at: now }),
        watch: (f) => {
          listeners.add(f);
          return () => void listeners.delete(f);
        },
      }),
    }),
    box = new Command(plug, { here: () => ETH.id, open }, { now: () => now, copy }),
    row = () => box.read().rows.find((r) => r.id === 'answer')!;
  box.open();
  box.type('eth spread');
  const before = row();
  expect(before.acts?.[0]?.id).toBe('open');
  quote = { ...quote, bid: '1499', ask: '1501' };
  for (const notify of listeners) notify();
  await drawn();
  const shown = row();
  expect(shown.acts?.[0]?.do).toEqual({ to: 'copy', text: '2' });
  box.run(shown);
  expect(copy).not.toHaveBeenCalled();
  now += UNSEEN;
  box.run(before);
  expect(open).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
  box.run(shown);
  expect(copy).toHaveBeenCalledExactlyOnceWith('2');
});

// Catches: Enter copying a percentage or opening a market after the person saw a position amount.
it.each(['eth at 1600', 'eth profit', 'eth funding'])('rejects a press on %s as the answer changes meaning', (line) => {
  let old = false;
  const box = new Command(
    basePlug({
      positions: { ...live([ethPos]), read: () => ({ is: old ? 'old' : 'known', value: [ethPos], at: 1 }) },
      quote: () => live(partial<Quote>({ mark: '1500', funding: { rate: '0.001', everyHours: 1, next: 5000 } })),
      whatIf: () => ({
        equity: null,
        change: '100',
        openProfit: '100',
        free: null,
        positions: [{ market: ETH.id, profit: '100', ends: null }],
      }),
    }),
    { here: () => ETH.id, open: () => undefined },
  );
  box.open();
  box.type(line);
  const shown = box.read().rows.find((r) => r.id === 'answer')!;
  expect(shown.acts?.[0]?.id).toBe('copy');
  expect(box.turned(shown)).toBe(false);
  old = true;
  expect(box.turned(shown)).toBe(true);
  if (line === 'eth at 1600') expect(box.read().rows.find((r) => r.id === 'answer')?.note).toContain('Checking');
});

// Catches: a command row kept open while a partial stop changed or its read went stale.
it('offers to cover the rest only at a confirmed price and leaves Close available', () => {
  const p = { ...ethPos, stop: { ...ethPos.stop!, covers: '0.25' } };
  const row = partial<Row>({ thing: { is: 'position', position: p, market: ETH } });
  const actions = (is: 'old' | 'known', trigger = '1400') => {
    const positions: Live<readonly Position[]> = {
      ...live([p]),
      read: () => ({ is, value: [{ ...p, stop: { ...p.stop, trigger } }], at: 0 }),
    };
    const seen = partial<Seen>({
      plug: basePlug({ positions }),
      mine: partial<Seen['mine']>({ points: () => 0 }),
      host: { here: () => ETH.id, open: () => undefined },
    });
    const options = actsOf(seen, row);
    const danger = partial<Danger>({
      market: ETH.id,
      kind: 'no stop',
      fix: { do: 'protect', market: ETH.id, stop: trigger, target: 'keep' },
    });
    const warning = partial<Row>({ thing: { is: 'danger', danger, market: ETH } });
    expect(actsOf(seen, warning).some((a) => a.id === 'fix')).toBe(is === 'known');
    expect(options.some((a) => a.id === 'close' && !a.off)).toBe(true);
    return options.some((a) => a.id === 'cover');
  };
  expect([actions('known', '1400.0'), actions('old'), actions('known', '1420')]).toEqual([true, false, false]);
});

// Catches: a missing perpetual rate reported as a market without funding.
it('distinguishes a missing funding rate from a zero rate and a spot market', () => {
  function funding(kind: Market['kind'], rate: Quote['funding']) {
    const market = { ...ETH, kind, id: kind === 'spot' ? 'ETH-USDC' : ETH.id };
    const box = new Command(
      basePlug({ markets: live([market]), positions: live([]), quote: () => live(partial<Quote>({ mark: '1500', funding: rate })) }),
      { here: () => market.id, open: () => undefined },
    );
    box.open();
    box.type('eth funding');
    return box.read().rows.find((r) => r.id === 'answer');
  }
  const unavailable = funding('perp', null);
  expect(unavailable?.title).toMatch(/funding.*(unknown|not known|unavailable|can’t be read)/i);
  expect(unavailable?.acts?.some((a) => a.id === 'copy')).toBe(false);
  expect(funding('perp', { rate: '0', everyHours: 1, next: 5000 })?.title).toBe('Nobody pays');
  expect(funding('spot', null)?.title).toMatch(/no funding/);
});

// Catches: "take profit off eth", "stop out eth" and "alert close eth" leaking into "Close half" or other market orders
// because NOW overrode WAITS and ALSO.half included "take profit".
it('never offers a close or market order under stop, target or alert phrases even when "off", "out" or "close" appears', () => {
  const box = new Command(
    basePlug({
      say: () => ({
        draft: null,
        parts: [{ text: 'eth', means: 'ETH' }],
        problems: [{ field: 'price', words: 'Missing price.', weight: 'stops' }],
        next: [],
      }),
    }),
    { here: () => 'ETH-PERP', open: () => undefined },
  );
  box.open();
  for (const line of ['take profit off eth', 'take stop off eth', 'stop out eth', 'stop off eth', 'alert close eth', 'alarm out eth']) {
    box.type(line);
    const rows = box.read().rows;
    const marketOrders = rows.filter(
      (r) => r.do?.to === 'review' && (r.do.draft.do === 'close' || r.do.draft.do === 'flip' || r.do.draft.do === 'open'),
    );
    expect([line, marketOrders.map((r) => r.title)]).toEqual([line, []]);
    expect([line, rows.filter((r) => r.id === 'line' && !r.off)]).toEqual([line, []]);
    expect([
      line,
      rows
        .filter((r) => r.id !== 'line')
        .map((r) => r.title)
        .filter((t) => /close|sell|buy|turn|add/i.test(t)),
    ]).toEqual([line, []]);
  }
  // Plain close-half and explicit stop/target removal still work.
  box.type('close half eth');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Close half');
  box.type('eth half off');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Close half');
  box.type('remove target eth');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Remove take profit');
  box.type('cancel stop eth');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Take the stop loss away');
});

// Catches: the command box falling back to a runnable suggestion once the prefilled form refuses an explicit number.
it('leaves only a correction when a number in a command cannot be read exactly', () => {
  const opened = vi.fn();
  const box = new Command(basePlug(), { here: () => 'ETH-PERP', open: opened });
  box.open();
  for (const line of ['buy $500 eth at 0.0000000000000000001', 'stop eth at 1.2.3', 'auto top up eth max 1e-9']) {
    box.type(line);
    const rows = box.read().rows;
    expect(rows).toMatchObject([{ off: expect.stringContaining('decimal') }]);
    box.run(rows[0]);
    expect(box.read().step).toBe('list');
    expect(opened).not.toHaveBeenCalled();
  }
  box.type('close half eth');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Close half');
});

// A stop or target can also be a percentage. Only the reader's resolved size can label the order.
it.each(['typed', 'spoken'])('shows the %s size basis alongside leverage and stop without changing the draft', (input) => {
  const order = {
    do: 'open',
    market: ETH.id,
    side: 'long',
    kind: 'market',
    stop: '1470',
    target: 'none',
    leverage: '5',
    marginMode: 'isolated',
  } as const;
  const quantity = { in: 'quote', amount: '5000' } as const;
  const said: Said = {
    draft: { ...order, size: quantity },
    parts: [
      { text: 'eth', means: 'ETH' },
      { text: '2%', means: 'stop 2 % away' },
      { text: '50%', means: 'Order value · 50% of available USDC' },
    ],
    problems: [],
    next: [],
  };
  const plug = basePlug({ say: () => said, preview: () => partial<ReturnType<Plug['preview']>>({ problems: [] }) });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
  box.open();
  const read = (line: string) => {
    if (input === 'spoken') box.say(line);
    else box.type(line);
    return box.read().rows.find((r) => r.id === 'line');
  };
  expect(read('long eth 50% 5x stop 2%')).toMatchObject({
    note: expect.stringMatching(/Order value · 50% of available USDC · at market · stop 1,?470.*5× isolated/),
    thing: { said: { draft: { ...order, size: quantity } } },
  });
  said.draft = { ...order, size: { in: 'risk', amount: '100' } };
  said.parts = [{ text: '1%', means: 'Risk · 1% of equity' }];
  expect(read('long eth risk 1% 5x stop 2%')?.note).toContain('Risk · 1% of equity');
  said.draft = { ...order, size: quantity };
  said.parts = [{ text: '2%', means: 'stop 2 % away' }];
  expect(read('long eth $5000 5x stop 2%')?.note).toMatch(/^at market · stop/);
  said.draft = null;
  said.problems = [{ field: 'size', words: 'Specify an order value.', weight: 'stops' }];
  expect(read('long eth 50% margin 5x stop 2%')?.off).toBe('Specify an order value.');
  box.close();
});

// Catches: negated lines ("don't close eth", "never flip eth", "don't close everything") offering an executable order action
// or letting `elsewhere` splice out the parser's refusal row.
it('refuses negated commands without offering trade actions or splicing away the refusal row', () => {
  const refusal: Said = {
    draft: null,
    parts: [{ text: 'not', means: 'not' }],
    problems: [{ field: 'account', words: 'Nothing is sent when you say not to.', weight: 'stops' }],
    next: [],
  };
  const box = new Command(basePlug({ say: () => refusal }), { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  for (const line of ["don't close eth", 'do not sell eth', 'never flip eth', "don't close everything", "don't cancel all orders"]) {
    box.type(line);
    const rows = box.read().rows;
    expect([line, rows[0]?.id, rows[0]?.off]).toEqual([line, 'line', 'Nothing is sent when you say not to.']);
    const runnableReviews = rows.filter((r) => !r.off && (r.do?.to === 'review' || r.acts?.some((a) => !a.off && a.do.to === 'review')));
    expect([line, runnableReviews.map((r) => r.id)]).toEqual([line, []]);
  }
});

// Catches: uncaught throws from find() / again() inside Command.refresh(), Command.tick() and Command.repeat(),
// which previously crashed subscribers and left stale trade rows executable on Enter.
it('clears stale rows and refuses cleanly when find() or again() throws during refresh(), tick() or repeat()', async () => {
  const reported = vi.fn();
  vi.stubGlobal('reportError', reported);
  const posListeners = new Set<() => void>(),
    quoteListeners = new Set<() => void>(),
    closeHalf: Draft = { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
    review = vi.fn();
  let breakSay = false,
    breakQuote = false;

  const plug = basePlug({
    positions: {
      read: () => ({ is: 'known', value: [], at: 0 }),
      watch: (f) => {
        posListeners.add(f);
        return () => void posListeners.delete(f);
      },
    },
    quote: () => ({
      read: () => {
        if (breakQuote) throw new Error('quote boom');
        return { is: 'known', value: partial<Quote>({ mark: '1500' }), at: 0 };
      },
      watch: (f) => {
        quoteListeners.add(f);
        return () => void quoteListeners.delete(f);
      },
    }),
    say: (line) => {
      if (breakSay) throw new Error('say boom');
      return { draft: line === 'close half' ? closeHalf : null, parts: [], problems: [], next: [] };
    },
  });

  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined, review });
  box.open();
  box.type('close half');
  expect(box.read().rows[0]).toMatchObject({ id: 'line', title: 'Close half of ETH' });

  // 1. Live store notification triggers refresh() while find() throws: stale rows are cleared, no uncaught error.
  breakSay = true;
  for (const f of posListeners) f();
  await drawn();
  expect(box.read()).toMatchObject({ rows: [], at: -1, hint: 'This line can’t be read here.' });
  expect(reported).toHaveBeenCalledTimes(1);

  // 2. User presses Enter right as find() starts throwing: run() calls refresh(), clears stale row, and never reviews it.
  breakSay = false;
  box.type('close half ');
  box.type('close half');
  const stale = box.read().rows[0]!;
  expect(stale).toMatchObject({ id: 'line', title: 'Close half of ETH' });
  breakSay = true;
  box.run(stale);
  expect(review).not.toHaveBeenCalled();
  expect(box.read()).toMatchObject({ rows: [], at: -1, hint: 'It isn’t there any more.' });
  expect(reported).toHaveBeenCalledTimes(2);

  // 3. Repeat (⌘.) catches throws from lastRow() cleanly.
  breakSay = false;
  box.type('close half ');
  box.type('close half');
  box.run(box.read().rows[0]!);
  expect(review).toHaveBeenCalledTimes(1);
  box.open();
  breakSay = true;
  box.repeat();
  expect(review).toHaveBeenCalledTimes(1);
  expect(box.read().hint).toBe('The last thing can’t be done again now.');
  expect(reported).toHaveBeenCalledTimes(3);

  // 4. Quote update triggers tick() while again() throws: row is marked gone without throwing uncaught.
  breakSay = false;
  box.type('eth at 1600');
  await drawn();
  expect(box.read().rows[0]).toMatchObject({ id: 'answer', of: ['ETH-PERP'] });
  breakQuote = true;
  for (const f of quoteListeners) f();
  await drawn();
  expect(box.read().rows[0]).toMatchObject({ id: 'answer', gone: true });
  expect(reported).toHaveBeenCalledTimes(4);
});

// Catches: Command.list() leaving step === 'ask' after typing into a host that doesn't render ask sheets,
// permanently deadlocking subsequent run() calls, while still keeping an in-flight sending review intact on reopen.
it('resets step to list when typing out of an ask sheet without clobbering an in-flight sending review', async () => {
  const closeHalf: Draft = { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
    review = vi.fn();
  const plug = basePlug({
    say: (line) => ({ draft: line === 'close half' ? closeHalf : null, parts: [], problems: [], next: [] }),
  });
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined, review });
  box.open();
  box.type('see any account');
  box.run(box.read().rows[0]!);
  expect(box.read().step).toBe('ask');
  expect(box.read().ask).not.toBeNull();

  // Typing immediately recovers to step: 'list' so Enter/run works again.
  box.type('close half');
  expect(box.read()).toMatchObject({ step: 'list', ask: null });
  box.run(box.read().rows[0]!);
  expect(review).toHaveBeenCalledWith(closeHalf);

  // Reopening while a built-in review is actively sending must preserve step: 'review'.
  let now = 1_000;
  const pendingPlug = basePlug({
    say: (line) => ({ draft: line === 'close half' ? closeHalf : null, parts: [], problems: [], next: [] }),
    review: async (draft) => partial<Reviewed>({ id: 'rev-1', draft, until: now + 30_000, words: 'Close half of ETH' }),
    send: () => new Promise(() => undefined),
  });
  const sendingBox = new Command(
    pendingPlug,
    { here: () => 'ETH-PERP', open: () => undefined },
    { now: () => now, later: () => undefined },
  );
  sendingBox.open();
  sendingBox.type('close half');
  sendingBox.run(sendingBox.read().rows[0]!);
  await vi.waitFor(() => expect(sendingBox.read().review?.state).toBe('ready'), { interval: 1 });
  sendingBox.drawn('rev-1');
  now += 1_000;
  sendingBox.confirm();
  expect(sendingBox.read().review?.state).toBe('sending');
  sendingBox.close();
  sendingBox.open();
  expect(sendingBox.read()).toMatchObject({ open: true, step: 'review', review: { state: 'sending' } });
});

// Catches: a change to just the size also undoing a new price while the form was open.
it('checks the same order at submit and distinguishes a lost read from a closed order', () => {
  const order: Order = {
    id: 'o',
    market: ETH.id,
    kind: 'limit',
    side: 'buy',
    size: '2',
    filled: '0',
    price: '1400',
    trigger: null,
    closesOnly: false,
    at: 0,
  };
  let read: ReturnType<Plug['orders']['read']> = live([order]).read();
  const plug = basePlug({ orders: { ...live([]), read: () => read } });
  const seen = partial<Seen>({
    plug,
    mine: partial<Seen['mine']>({ points: () => 0 }),
    host: { here: () => ETH.id, open: () => undefined },
  });
  const row = partial<Row>({ thing: { is: 'order', order, market: ETH } });
  const edit = actsOf(seen, row).find((a) => a.id === 'change')?.do;
  if (edit?.to !== 'ask') throw new Error('No change form');
  const submit = () => edit.ask.done({ price: '1400', size: '3' });
  for (const state of [
    { is: 'old', at: 0, value: [order] },
    { is: 'old', at: 0, value: [] },
    { is: 'loading' },
    { is: 'unknown', why: 'offline' },
  ] as const) {
    read = state;
    expect(submit(), state.is).toMatchObject({ field: 'price', words: expect.stringMatching(/checked|read/) });
  }
  read = live([]).read();
  expect(submit()).toMatchObject({ field: 'price', words: expect.stringContaining('isn’t open') });
  for (const next of [{ price: '1450' }, { size: '1' }, { target: '1550' }, { market: 'BTC-PERP' }]) {
    read = live([{ ...order, ...next }]).read();
    expect(submit(), JSON.stringify(next)).toMatchObject({ field: 'price', words: expect.stringContaining('changed') });
  }
  read = live([{ ...order, price: '1400.00', size: '2.0', filled: '1' }]).read();
  expect(submit()).toEqual({ to: 'review', draft: { do: 'change order', orderId: 'o', size: '3' } });
});

// Catches: a spoken question or its competing transcription becoming a trade when the order parser recognises a verb.
it('keeps a question read-only even if another transcript sounds like an order', () => {
  const say = vi.fn(() => partial<Said>({ draft: { do: 'close all' }, parts: [], problems: [], next: [] }));
  const plug = basePlug({ lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }), say });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
  box.open('Am I safe?');
  for (const [first, other] of [
    ['sell all eth', 'bin ich sicher?'],
    ['Can I sleep?', 'buy eth'],
    ['should I sell ETH?', 'sell eth'],
    ['How do I sell ETH?', 'sell eth'],
  ] as const) {
    box.say(first, [first, other]);
    expect(box.read().rows.map((r) => r.id)).toEqual(['question']);
    expect(box.read().acts).toEqual([]);
    box.run(box.read().rows[0]);
    expect(box.read().review).toBeNull();
  }
  expect(say).not.toHaveBeenCalled();
  box.close();
});

// Catches: stale coverage saying a position is protected and a missing liquidation price silently losing the nearest comparison.
it('does not certify an unread exit even when another position can be read', () => {
  const plug = basePlug({
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    positions: live([
      { ...ethPos, room: '0.1', liquidation: '1350' },
      { ...ethPos, market: 'BTC-PERP', room: null, liquidation: null, guardsRead: 'old' },
    ]),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
  box.open('Are all my stops set?');
  expect(box.read().rows[0]?.title).toContain('can’t tell');
  box.type('Which trade is closest to liquidation?');
  expect(box.read().rows[0]?.title).toContain('can’t tell');
  box.close();
});

// Catches: "XRP is closest to a forced close at $4.841833, 130.5634761904761905% away."
it('says how far the nearest liquidation is in a figure somebody can read, and never farther than it is', () => {
  const says = (room: string): string => {
    const plug = basePlug({
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      positions: live([{ ...ethPos, room, liquidation: '1350' }]),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
    box.open('How far am I from liquidation?');
    const { title } = box.read().rows[0]!;
    box.close();
    return title;
  };
  expect(says('1.305634761904761905')).toBe('ETH is closest to liquidation at $1,350, 130.5% away.');
  expect(says('0.0999')).toContain('9.9% away');
  expect(says('0.00456')).toContain('0.45% away');
});

// Catches: an old Add a stop button using a different live price by the time it is pressed.
it('rejects a changed stop and never repeats a question as a trade', () => {
  const line = (stop: string): import('../../plug/lines.ts').Line => ({
    id: 'eth-stop',
    moment: 'leave',
    words: 'ETH has no stop.',
    market: ETH.id,
    stake: '15',
    until: null,
    button: 'Add a stop',
    press: { do: 'protect', market: ETH.id, stop, target: 'keep' },
  });
  let shown = line('1400');
  const prepareStop = vi.fn();
  const plug = basePlug({
    positions: live([{ ...ethPos, stop: null }]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: { ...live(shown), read: () => live(shown).read() } }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop });
  box.open('Can I sleep?');
  const before = box.read().rows[0]!;
  expect(before.acts?.[0]?.title).toBe('Add a stop');
  shown = line('1450');
  box.run(before);
  expect(prepareStop).not.toHaveBeenCalled();
  expect(box.read().review).toBeNull();
  box.close();
});

// Catches: "No. ETH has no stop" with nothing to press, because Home and the desk stay quiet about a trade its worst day wouldn't close (#18898).
it('offers the stop with its answer also when Home and the desk stay quiet about the trade', () => {
  const prepareStop = vi.fn();
  const fix = { do: 'protect', market: ETH.id, stop: '1450', target: 'keep' } as const;
  const plug = basePlug({
    positions: live([{ ...ethPos, stop: null, guardsRead: 'known' }]),
    dangers: live([{ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix }]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop });
  box.open('Am I safe?');
  const row = box.read().rows[0]!;
  expect(row.title).toContain('No. Your ETH trade has no stop loss');
  expect(row.acts?.map((one) => one.title)).toEqual(['Set stop loss']);
  box.run(row);
  expect(prepareStop.mock.calls[0]?.[0]).toMatchObject({ market: ETH.id, press: fix });
  box.close();
});

// Catches: "which trades have no stop loss" that names the bare ones and leaves nothing to press, or passes over a stop that couldn't be read (#22599).
it.each(['which trades have no stop loss', 'naked positions', 'am i protected'])('“%s” names each trade and sets the stop', (typed) => {
  const prepareStop = vi.fn();
  const fix = (market: string, stop: string) => ({ do: 'protect', market, stop, target: 'keep' }) as const;
  const trade = (market: string, size: string, mark: string, more: Partial<Position> = {}) =>
    partial<Position>({ ...ethPos, market, size, entry: mark, mark, stop: null, guardsRead: 'known', ...more });
  const stop = { orderId: 's1', trigger: '90', result: '-10', open: '-10', ahead: '-10' };
  const [btc, eth] = [trade('BTC-PERP', '50', '49000'), trade(ETH.id, '2500', '1560')];
  const sol = trade('SOL-PERP', '1', '100', { stop });
  const dark = trade('SOL-PERP', '1', '100', { guardsRead: 'unknown' });
  const asked = (positions: Position[], run = false) => {
    const plug = basePlug({
      positions: live(positions),
      dangers: live(
        [fix('BTC-PERP', '47530'), fix(ETH.id, '1528.8')]
          .filter((one) => positions.some((p) => p.market === one.market))
          .map((one) => ({ kind: 'no stop' as const, market: one.market, words: 'It has no stop.', cost: '300', fix: one })),
      ),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop });
    box.open(typed);
    const row = box.read().rows[0]!;
    if (run) box.run(row);
    box.close();
    return [row.title, row.acts?.find((one) => one.id === 'stop')?.title];
  };
  expect(asked([sol])).toEqual(['Every open trade has a stop for the full size.', undefined]);
  expect(asked([eth, sol])).toEqual(['ETH has no stop loss.', 'Set stop loss']);
  expect(asked([btc, eth, dark], true)).toEqual(['BTC and ETH have no stop loss. Stop loss unknown: SOL.', 'Set stop loss for ETH']);
  expect(prepareStop.mock.calls[0]?.[0]).toMatchObject({ market: ETH.id, press: fix(ETH.id, '1528.8') });
  const unknown = asked([dark]);
  expect(unknown[0]).toMatch(/can’t tell/);
  expect(unknown[1]).toBeUndefined();
});

// Catches: every tick of the market making Enter deaf for 0.6 s beside "No. BTC has no stop" (met on the beta, real Brave).
it('lets Enter through when only the offered stop went along with the market', () => {
  let shown = '47493';
  const prepareStop = vi.fn();
  const lines = {
    ...live(null),
    read: () =>
      live({
        id: 'eth-stop',
        moment: 'leave' as const,
        words: 'ETH has no stop.',
        market: ETH.id,
        stake: '15',
        until: null,
        button: 'Add a stop',
        press: { do: 'protect' as const, market: ETH.id, stop: shown, target: 'keep' as const },
      }).read(),
  };
  const plug = basePlug({
    positions: live([{ ...ethPos, stop: null }]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: lines }),
  });
  let at = 0;
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop }, { now: () => at });
  box.open('Am I safe?');
  at = 5000;
  shown = '47494';
  expect(box.turned(box.read().rows[0]!)).toBe(false);
  at = 5100;
  box.run(box.read().rows[0]);
  expect(box.read().hint).toBeNull();
  expect(prepareStop).toHaveBeenCalledTimes(1);
  expect(prepareStop.mock.calls[0]![0]).toMatchObject({ press: { stop: '47494' } });
  box.close();
});

// Catches: Enter refused with "This just changed" because Home's own line about the very same stop arrived a moment later (met on the beta, real Brave).
it('lets Enter through when only the reader of the same stop changed, and not when the trade did', () => {
  const prepareStop = vi.fn();
  const offer = (id: string, market = ETH.id) =>
    live({
      id,
      moment: 'leave' as const,
      words: `${market === ETH.id ? 'ETH' : 'BTC'} has no stop.`,
      market,
      stake: '15',
      until: null,
      button: 'Add a stop',
      press: { do: 'protect' as const, market, stop: '1500', target: 'keep' as const },
    }).read();
  let now = offer(`leave:walk:${ETH.id}`);
  const plug = basePlug({
    positions: live([
      { ...ethPos, stop: null },
      { ...ethPos, market: 'BTC-PERP', stop: null },
    ]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: { ...live(null), read: () => now } }),
  });
  let at = 0;
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop }, { now: () => at });
  box.open('Am I safe?');
  at = 5000;
  now = offer(`leave:${ETH.id}:no-stop`);
  expect(box.turned(box.read().rows[0]!)).toBe(false);
  at = 5100;
  now = offer(`leave:BTC-PERP:no-stop`, 'BTC-PERP');
  box.run(box.read().rows[0]);
  expect(prepareStop).not.toHaveBeenCalled();
  expect(box.read().hint).toMatch(/just changed/);
  box.close();
});

// Catches: Enter refused right after the answer came, because the walk arrived 0.1 s later and brought another trade or another offer (met on the beta).
it('keeps the answer, its button and its Enter while the walk is still on its way', () => {
  const prepareStop = vi.fn();
  const fix = (market: string, stop: string) => ({ do: 'protect', market, stop, target: 'keep' }) as const;
  const trade = (market: string, size: string, mark: string) => ({
    ...ethPos,
    market,
    size,
    entry: mark,
    mark,
    stop: null,
    guardsRead: 'known' as const,
  });
  let walk: ReturnType<NonNullable<Plug['walkAway']>['read']> = { is: 'loading' };
  const plug = basePlug({
    positions: live([trade('BTC-PERP', '50', '49000'), trade(ETH.id, '2500', '1560')]),
    dangers: live([
      { kind: 'no stop', market: 'BTC-PERP', words: 'BTC has no stop.', cost: '300', fix: fix('BTC-PERP', '47530') },
      { kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix: fix(ETH.id, '1528.8') },
    ]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    walkAway: partial<NonNullable<Plug['walkAway']>>({ ...live(null), read: () => walk }),
  });
  let at = 0;
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop }, { now: () => at });
  box.open('Am I safe?');
  const before = box.read().rows[0]!;
  expect(before.title).toContain('No. ETH and BTC have no stop loss; ');
  at = 5000;
  walk = live({ walk: { is: 'not yet', line: 'BTC has no stop.', fix: fix('BTC-PERP', '47530') } }).read() as typeof walk;
  expect(box.turned(before)).toBe(false);
  expect(box.read().rows[0]!.title).toBe(before.title);
  at = 5100;
  box.run(box.read().rows[0]);
  expect(prepareStop.mock.calls[0]?.[0]).toMatchObject({ market: ETH.id, press: fix(ETH.id, '1528.8') });
  box.close();
});

// Catches: "You have 0 open orders" and "no open trades or orders" while our service or the exchange still buys a large order piece by piece.
it('counts an order that is worked off in pieces among the open ones, and claims no number while one of those lists can’t be read', () => {
  type Pieces = NonNullable<Plug['spreads']>['orders'];
  const spread = partial<Spread>({ id: 's', symbol: ETH.id, side: 'buy', totalQty: '20', filled: '4', status: 'active', paused: false });
  const twap = partial<OverTime>({ id: 't', market: ETH.id, side: 'buy', size: '2', filled: null, closesOnly: false });
  const waits = partial<Order>({ id: 'o', market: ETH.id, side: 'buy', kind: 'limit', role: 'entry', size: '1', filled: '0' });
  const says = (question: string, orders: Pieces, more: Partial<Plug> = {}) => {
    const plug = basePlug({
      positions: live([]),
      orders: live([waits]),
      dangers: live([]),
      holds: live([]),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      spreads: { orders, change: async () => false },
      ...more,
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
    box.open(question);
    const { title } = box.read().rows[0]!;
    box.close();
    return title;
  };
  const open = 'what am I waiting for';
  const end = 'excluding stop losses and take profits.';
  expect(says(open, live([spread]))).toBe(`You have 2 open orders ${end}`);
  expect(says(open, live([spread]), { overTime: live([twap]) })).toBe(`You have 3 open orders ${end}`);
  expect(says(open, live([{ ...spread, status: 'completed', filled: '20' }]))).toBe(`You have 1 open order ${end}`);
  expect(says('how many limit orders are waiting', live([spread]))).toBe(`You have 1 open limit order ${end}`);
  const unread: Pieces = { ...live([]), read: () => ({ is: 'unknown', why: '' }) };
  expect(says(open, unread)).not.toMatch(/\d/);
  expect(says('am I safe', live([]), { orders: live([]) })).toMatch(/no open trades or orders|Nothing is invested/);
  for (const list of [live([spread]), live([{ ...spread, paused: true }]), unread])
    expect(says('am I safe', list, { orders: live([]) })).not.toMatch(/no open|Nothing is invested/);
});

// Catches: "I can’t tell from the current account data" for the seconds in which the account is still being read, as if that were the answer.
it('says that it reads the account until all of it is here, and only then that it can’t tell', () => {
  const loading = { is: 'loading' } as const;
  type Read = { is: string; at?: number; value?: unknown; why?: string };
  const reads: Record<string, Read> = {};
  const over = <T>(name: string, value: T): Live<T> => ({ ...live(value), read: () => (reads[name] ?? live(value).read()) as Known<T> });
  const plug = basePlug({
    positions: over('positions', []),
    orders: over('orders', []),
    dangers: over('dangers', []),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: over('line', null) }),
    walkAway: over('walk', partial<Leaving>({ walk: { is: 'go', words: 'You can go', line: '', fix: null } })),
  });
  const says = (question: string) => {
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
    box.open(question);
    const [row] = box.read().rows;
    box.close();
    expect(row!.acts, question).toEqual([]);
    return row!.title;
  };
  const summary = live({ stays: {} }).read();
  for (const [name, read] of [
    ['positions', loading],
    ['orders', loading],
    ['dangers', loading],
    ['line', loading],
    ['walk', loading],
    ['walk', summary],
  ] as const) {
    reads[name] = read;
    expect(says('Am I safe?'), `${name} ${read.is}`).toBe('Reading your account…');
    expect(says('Bin ich sicher?'), `${name} ${read.is}`).toBe('Dein Konto wird gerade gelesen …');
    delete reads[name];
  }
  expect(says('Am I safe?')).toMatch(/^You have no open trades or orders/);
  // Offline it can stay like this, so it says that there is no answer and doesn't promise one.
  reads.positions = { is: 'old', at: 0, value: [] };
  expect(says('Am I safe?')).toBe('Your current risk can’t be confirmed.');
  expect(says('Bin ich sicher?')).toBe('Dein aktuelles Risiko lässt sich nicht bestätigen.');
  // Whoever can’t be read isn’t being read.
  reads.positions = { is: 'unknown', why: 'offline' };
  expect(says('Am I safe?')).toBe('I can’t tell from the current account data.');
  reads.positions = loading;
  expect(says('How far am I from liquidation?')).toBe('Reading your account…');
});

// Catches: "You have no open trades or orders" for two seconds, and then "No. $2,500 of your safe money is still in trading." (seen on the beta):
// the line about it was silent only because the safe money was still being read.
it('gives no all-clear before the safe money, the held orders and the own limits have been read', async () => {
  const loading = { is: 'loading' } as const,
    unread = { is: 'unknown', why: 'offline' } as const;
  const covered = { target: '2500', outsideSafe: '2500', covered: true },
    short = { target: '2500', outsideSafe: '0', covered: false };
  const known = (value: Partial<SafeMoneyStatus>): Known<SafeMoneyStatus> => ({ is: 'known', value: partial(value), at: 0 });
  let status = known(covered),
    holds: Known<never[]> = { is: 'known', value: [], at: 0 },
    rules: Known<Rules> = { is: 'known', value: partial<Rules>({}), at: 0 },
    line: { words: string } | null = null,
    changed = (): void => undefined;
  const plug = basePlug({
    positions: live([]),
    orders: live([]),
    dangers: live([]),
    holds: { ...live([]), read: () => holds },
    rest: partial<NonNullable<Plug['rest']>>({ rules: { ...live({} as never), read: () => rules } }),
    safeMoney: partial<NonNullable<Plug['safeMoney']>>({
      status: {
        read: () => status,
        watch: (tell) => {
          changed = tell;
          return () => undefined;
        },
      },
    }),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: { ...live(null), read: () => live(line as never).read() } }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
  const says = (question: string) => {
    box.close();
    box.open(question);
    return box.read().rows[0]!.title;
  };
  const clear = 'Yes. Nothing is invested now, so price drops can’t lower your dollars.',
    reading = 'Reading your account…';
  expect(says('Am I safe?')).toBe(clear);
  for (const one of [loading, known({ ...short, outsideSafe: null, coming: true }), known({ ...short, coming: true })]) {
    status = one;
    for (const question of ['Am I safe?', 'Can I sleep?']) expect(says(question), JSON.stringify(one)).toBe(reading);
  }
  // It has been read: the answer comes by itself, and it is the only one that was ever given.
  says('Am I safe?');
  status = known(short);
  line = {
    moment: 'start',
    words: '$2,500 of your safe money is still in trading. Move it out?',
    button: 'Move $2,501',
    press: null,
    until: null,
  } as never;
  changed();
  await drawn();
  expect(box.read().rows[0]!.title).toBe('No. $2,500 of your safe money is still in trading.');
  line = null;
  for (const one of [unread, known({ ...short, outsideSafe: null })]) {
    status = one;
    expect(says('Am I safe?'), JSON.stringify(one)).toBe('I can’t tell from the current account data.');
  }
  status = known(covered);
  holds = loading;
  expect(says('Am I safe?')).toBe(reading);
  holds = { is: 'known', value: [], at: 0 };
  rules = loading;
  expect(says('Am I safe?')).toBe(reading);
  rules = { is: 'known', value: partial<Rules>({}), at: 0 };
  expect(says('Am I safe?')).toBe(clear);
  box.close();
});

// Catches: three answers in one second ("A 10% fall would cost you $29.82", "Its worst day would cost you $72.84", "Your safe money is still in
// trading"), and then the last of them held back for a quarter of a minute by a check that could not change it. Both seen on the beta.
it('waits with a finding for what can change it, and for nothing else', async () => {
  type Days = NonNullable<NonNullable<Plug['lines']>['worstDay']>;
  let days: ReturnType<Days['read']> = { is: 'known', value: {}, at: 0 },
    trades: Known<readonly Position[]> = { is: 'known', value: [{ ...ethPos, stop: null }], at: 0 },
    heard = (): void => undefined;
  const line = {
    moment: 'start',
    words: 'Your $2,500 safe money is still in trading. Move it out?',
    button: null,
    press: null,
    until: null,
  };
  const plug = basePlug({
    positions: { ...live([]), read: () => trades },
    orders: live([]),
    dangers: live([partial<Danger>({ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: null, fix: null })]),
    // The check of the whole account has only its summary, and stays there.
    walkAway: live(partial<Leaving>({ stays: partial<Leaving['stays']>({}) })),
    lines: partial<NonNullable<Plug['lines']>>({
      on: true,
      now: live(line as never),
      worstDay: {
        read: () => days,
        watch: (tell) => {
          heard = tell;
          return () => undefined;
        },
      },
    }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
  box.open('Am I safe?');
  const says = () => box.read().rows[0]!.title;
  expect(says()).toBe('Reading your account…');
  // Nobody could read that coin's history: this is an answer too.
  days = { is: 'known', value: { [ETH.id]: { down: null, up: null } }, at: 0 };
  heard();
  await drawn();
  expect(says()).toBe('No. Your $2,500 safe money is still in trading.');
  // It is only being refreshed.
  trades = { is: 'old', value: [{ ...ethPos, stop: null }], at: 0 };
  heard();
  await drawn();
  expect(says()).toBe('No. Your $2,500 safe money is still in trading.');
  box.close();
});

// Catches: "Sign in to check your account." with nothing to press, for somebody who came without an account.
it('a question that needs an account leads a visitor to the sign-in', () => {
  const went: unknown[] = [];
  const plug = basePlug({
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    who: live(partial<import('../../plug.ts').Who>({ as: 'visitor' })),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, visit: (to) => void went.push(to) });
  box.open('Am I safe?');
  const row = box.read().rows[0]!;
  expect(row).toMatchObject({ title: 'Sign in to check your account.', acts: [{ title: 'Sign in' }] });
  box.run(row);
  expect(went).toEqual([{ room: 'door' }]);
});

// Catches: "Reading your prices and trades…" that never ends, for somebody who has no account that could be read (seen on the beta).
it('says that there is nothing yet when a visitor asks what a move would do, and leads to the sign-in', () => {
  const went: unknown[] = [];
  const box = new Command(basePlug({ who: live(partial<import('../../plug.ts').Who>({ as: 'visitor' })) }), {
    here: () => ETH.id,
    open: () => undefined,
    visit: (to) => void went.push(to),
  });
  for (const text of ['what if everything falls 10%', 'What if btc falls 20%', 'if eth goes to 1200']) {
    box.open(text);
    expect([text, box.read().rows.map((r) => r.title)]).toEqual([
      text,
      ['You have no trades here yet. View a public account on Home, or sign in.'],
    ]);
  }
  box.run(box.read().rows[0]!);
  expect(went).toEqual([{ room: 'door' }]);
});

// Catches: "Sign in to check your account." over a borrowed account whose trades without a stop stand right there, or an order offered for it.
it('answers for the account on screen while somebody only looks at it, says whose answer it is, and offers nothing', () => {
  const trade = (market: string, value: string, more: Partial<Position> = {}): Position => ({
    ...ethPos,
    market,
    value,
    stop: null,
    ...more,
  });
  let [trades, prices]: ('known' | 'old')[] = ['known', 'known'];
  const as = <T>(is: () => 'known' | 'old' | undefined, value: T): Live<T> => ({
    ...live(value),
    read: () => ({ is: is() ?? 'known', value, at: 0 }),
  });
  const looked = (all: readonly Position[]) =>
    partial<Plug>({
      mode: 'watching',
      positions: as(() => trades, all),
      holdings: live([]),
      orders: live([]),
      quotes: as(() => prices, {}),
    });
  const found = partial<Found>({ address: null, at: 0, here: '1', dollars: '1', trades: [] });
  const says = (question: string, all: readonly Position[], who: 'visitor' | 'person' = 'visitor') => {
    // On Home the page's own data stands beside it: a visitor has none, and a person's own trade must not answer for this account.
    const plug = basePlug({
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      who: live(partial<import('../../plug.ts').Who>({ as: who })),
      copy: partial<NonNullable<Plug['copy']>>({
        now: live<CopyNow>({ at: 'read', found, asks: null, refused: null, made: null, visiting: true }),
        desk: () => looked(all),
      }),
    });
    return [plug, { ...plug, ...looked(all) }].map((one) => {
      const box = new Command(one, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
      box.open(question);
      const row = box.read().rows[0]!;
      box.close();
      // No order and no stop: at most the next question.
      expect(
        row.acts?.filter((a) => a.do.to !== 'line'),
        question,
      ).toEqual([]);
      return row.title;
    });
  };
  const both = (words: string) => [words, words];
  const ant = trade('ANT-PERP', '20000');
  const covered = { stop: ethPos.stop };
  expect(says('Am I safe?', [trade('HYPE-PERP', '3400'), ant])).toEqual(both('This account: no. ANT and HYPE have no stop loss.'));
  expect(says('Am I safe?', [trade('HYPE-PERP', '3400', covered), ant], 'person')).toEqual(both('This account: no. ANT has no stop loss.'));
  expect(says('Bin ich sicher?', [ant])).toEqual(both('Dieses Konto: nein. ANT hat keinen Stop-Loss.'));
  const antShort = trade('ANT-PERP', '20000', { side: 'short' });
  expect(says('Am I safe?', [antShort])).toEqual(both('This account: no. ANT has no stop loss.'));
  expect(says('Bin ich sicher?', [antShort])).toEqual(both('Dieses Konto: nein. ANT hat keinen Stop-Loss.'));
  expect(says('Am I safe?', [ant, trade('A-PERP', '3'), trade('B-PERP', '2'), trade('C-PERP', '1')])).toEqual(
    both('This account: no. ANT, A, B and C have no stop loss.'),
  );
  // Asked the other way round, a "no" would say the opposite of the truth.
  for (const asked of ['Am I in trouble?', 'Am I at risk?', 'Should I worry?', 'Are any trades without a stop?'])
    expect(says(asked, [ant]), asked).toEqual(both('This account: ANT has no stop loss.'));
  expect(says('Bin ich in Gefahr?', [ant])).toEqual(both('Dieses Konto: ANT hat keinen Stop-Loss.'));
  expect(says('Am I safe?', [{ ...ant, ...covered }])).toEqual(
    both('This account: every trade has a stop loss for all of it. More can’t be checked from here.'),
  );
  expect(says('Am I safe?', [{ ...ant, guardsRead: 'unknown' }])).toEqual(both('This account: its stop losses couldn’t be read.'));
  expect(says('Am I safe?', [])).toEqual(both('This account has no open trades.'));
  // Catches: "every trade has a stop loss for all of it" still told after the connection was gone. One missing price isn't that.
  trades = 'old';
  expect(says('Am I safe?', [{ ...ant, ...covered }])[0]).toContain('every trade has a stop loss');
  prices = 'old';
  expect(says('Am I safe?', [{ ...ant, ...covered }])).toEqual(both('This account’s current risk can’t be confirmed.'));
  expect(says('How far am I from liquidation?', [])).toEqual(both('This account’s current risk can’t be confirmed.'));
});

// Catches: the worst day of a short taken off the account without what the same rise makes for the coin that is owned beside it (#20096, seen on the beta).
describe('"Am I safe?" for somebody who owns the coin that they trade', () => {
  const btc = (side: Position['side'], more: Partial<Position> = {}): Position => ({
    ...ethPos,
    market: 'BTC-PERP',
    side,
    size: '0.08',
    mark: '50000',
    value: '4000',
    profit: '0',
    marginMode: 'cross',
    stop: null,
    target: null,
    ...more,
  });
  const own = (where: Holding['where'], value: Dec | null = '4000'): Holding =>
    partial<Holding>({ asset: 'BTC', amount: '0.08', price: value && '50000', value, where });
  const asks = (question: string, trade: Position, holdings: Plug['holdings'], more: Partial<Plug> = {}) => {
    const box = new Command(
      basePlug({
        lines: partial<NonNullable<Plug['lines']>>({
          on: true,
          now: live(null),
          worstDay: live({ 'BTC-PERP': { down: '0.2', up: '0.1' } }),
        }),
        positions: live([trade]),
        account: live(partial<Account>({ equity: '6000', inTrading: '10000' })),
        dangers: live([partial<Danger>({ kind: 'no stop', market: 'BTC-PERP', cost: null, words: 'BTC has no stop.', fix: null })]),
        holdings,
        ...more,
      }),
      { here: () => ETH.id, open: () => undefined },
    );
    box.open(question);
    const row = box.read().rows[0]!;
    box.close();
    return row;
  };
  const stopped = (trigger: string) => ({ stop: partial<Exit>({ orderId: 's', trigger, result: null, open: null }) });
  const safe = (cost: string): Partial<Plug> => ({
    dangers: live([partial<Danger>({ kind: 'stop', market: 'BTC-PERP', cost })]),
    walkAway: live(partial<Leaving>({ walk: partial<Walk>({ is: 'go', covered: true, line: 'TEST' }) })),
  });
  it('takes the coin along on the worst day, both ways', () => {
    const [short, long] = (['short', 'long'] as const).map((side) => asks('Am I safe?', btc(side), live([own('trading')])).picture);
    expect(short).toMatchObject({ now: '10000', change: '0', after: '10000', says: 'After BTC’s worst day' });
    expect(short!.parts.map((p) => [p.name, p.makes])).toEqual([
      ['BTC', '-400'],
      ['Your BTC', '400'],
    ]);
    expect(long).toMatchObject({ now: '10000', change: '-1600', after: '8400' });
  });
  it('takes it along to the stop, and the sentence is then about the trade alone', () => {
    const row = asks('Am I safe?', btc('long', stopped('45000')), live([own('trading')]), safe('401.5'));
    expect(row.title).toBe(
      'If your stop loss is hit, your trade loses about $401.50 from here, not counting the BTC you own. A sudden jump can cost more.',
    );
    expect(row.picture).toMatchObject({ change: '-801.5', after: '9198.5', says: 'If your stop loss is hit' });
    expect(asks('Bin ich sicher?', btc('short', stopped('55000')), live([own('trading')]), safe('401.5')).title).toMatch(
      /^Wenn dein Stop-Loss greift, verliert dein Trade von jetzt an etwa 401,50 USD, deine eigenen BTC nicht mitgezählt\./,
    );
  });
  it('says what of it isn’t in the figure, and has no figure while nobody knows', () => {
    const wallet = asks('Am I safe?', btc('short'), live([own('wallet')])).picture;
    expect(wallet).toMatchObject({ after: '9600', left: ['BTC outside your trading account isn’t in this.'] });
    const read = (is: Known<readonly Holding[]>) => asks('Am I safe?', btc('short'), { ...live([]), read: () => is }).picture;
    expect(read({ is: 'loading' })).toMatchObject({ change: null, after: null, unsaid: 'Reading…' });
    expect(read({ is: 'unknown', why: 'offline' })).toMatchObject({ change: null, after: null, unsaid: 'Not known' });
    // Nothing of that coin: as it was.
    expect(asks('Am I safe?', btc('short'), live([])).picture).toMatchObject({ change: '-400', after: '9600' });
  });
  it('does the same for an account that somebody only looks at', () => {
    const looked = partial<Plug>({
      mode: 'watching',
      positions: live([btc('short', stopped('55000'))].map((p) => ({ ...p, stop: { ...p.stop!, open: '-400' } }))),
      orders: live([]),
      holdings: live([own('trading')]),
      account: live(partial<Account>({ equity: '6000', inTrading: '10000' })),
    });
    const { picture } = asks('Am I safe?', btc('long'), live([]), {
      copy: partial<NonNullable<Plug['copy']>>({
        now: live<CopyNow>({
          at: 'read',
          found: partial<Found>({ address: null, at: 0, here: '1', dollars: '1', trades: [] }),
          asks: null,
          refused: null,
          made: null,
          visiting: true,
        }),
        desk: (plug: Plug) => ({ ...plug, ...looked }),
      }),
    });
    expect(picture).toMatchObject({ change: '0', after: '10000', beforeFees: true });
    expect(picture!.parts.map((p) => p.name)).toEqual(['BTC', 'Its BTC']);
  });
});

// Catches: "I don’t understand that question" for "How much did I earn today?", while "How much did I make today?" is answered (#19948).
describe('what somebody earned, in other words than "make"', () => {
  const now = new Date(2026, 11, 30, 12).getTime(), // a Wednesday
    sums = (earned: Dec) => partial<Sums>({ earned });
  const asked = (line: string, of: (ask: ActivityAsk) => Partial<Activity>) => {
    vi.useFakeTimers({ now });
    const activity = vi.fn((ask: ActivityAsk) => ({
        ...live(partial<Activity>({ lines: [], gaps: [], more: false, ...of(ask) })),
        older: async () => false,
      })),
      review = vi.fn(),
      base = basePlug();
    const plug = {
      ...base,
      review,
      positions: live([]),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      money: { ...base.money!, activity },
    };
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
    box.open();
    box.type(line);
    const rows = box.read().rows.map(({ id, title, acts }) => ({ id, title, acts }));
    box.close();
    expect(review).not.toHaveBeenCalled();
    return { rows, asks: activity.mock.calls.map(([ask]) => ask) };
  };
  afterEach(() => vi.useRealTimers());
  const forms = ['What did I earn', 'How much did I earn', 'What was my result'];

  it.each([
    ['today', '120.5', 'made $120.50'],
    ['yesterday', '-40.25', 'lost $40.25'],
    ['this week', '-7', 'lost $7.00'],
    ['last week', '300', 'made $300.00'],
  ])('answers %s as it answers "make"', (when, earned, said) => {
    const make = asked(`How much did I make ${when}?`, () => ({ sums: sums(earned) }));
    expect(make.rows).toHaveLength(1);
    expect(make.rows[0]).toMatchObject({ id: 'question', acts: [] });
    expect(make.rows[0]!.title).toContain(`You ${said} `);
    expect(make.asks.length).toBeGreaterThan(0);
    for (const form of forms)
      expect(
        asked(`${form} ${when}?`, () => ({ sums: sums(earned) })),
        form,
      ).toEqual(make);
  });

  it('gives no sum where one is missing', () => {
    for (const missing of [{ sums: null }, { sums: sums('120.5'), gaps: ['a network'] }, { sums: { ...sums('120.5'), blind: ['HYPE'] } }])
      for (const form of ['How much did I make', ...forms]) {
        const { rows } = asked(`${form} today?`, () => missing);
        expect(rows, form).toHaveLength(1);
        expect(rows[0]!.title, form).not.toMatch(/\d|even/);
        expect(rows[0]!.acts, form).toEqual([]);
      }
  });

  // Catches: "Reading your account…" for good while the history can't be read, because a list that failed counted as one on its way (#22450).
  it('says that the history can’t be read, and waits only for what is still loading', () => {
    const failed = 'Your trades at the exchange couldn’t be read',
      loading = 'Older trades are still loading',
      says = (line: string, coming: string[]) => asked(line, () => ({ sums: null, coming })).rows[0]!.title;
    for (const line of [
      'How much did I make in the last 7 days',
      'How much did I pay in fees today?',
      'How much funding did I pay this week?',
    ]) {
      // and it names the list, so that somebody knows what is missing (#23192)
      expect(says(line, [failed]), line).toBe(`Your past trades can’t be read right now. ${failed}.`);
      expect(says(line, [loading]), line).toBe('Reading your account…');
      expect(says(line, [loading, failed]), line).toBe('Reading your account…');
    }
    // Catches: "Reading your account…" for as long as the service behind the wallet's list reads the network, which can be hours.
    const behind = 'Your wallet transfers on Base Sepolia since 04:23 are still loading';
    for (const line of ['How much did I make in the last 7 days', 'How much did I pay in fees today?']) {
      expect(says(line, [behind]), line).toBe(`I can’t tell from the current account data. ${behind}.`);
      expect(says(line, [behind, failed]), line).toBe(`Your past trades can’t be read right now. ${failed}.`);
    }
    // A fee nobody knows is named too: "I can't tell" alone left the person guessing (#23192).
    const unpaid = asked('How much did I make this week?', () => ({
      sums: { ...sums('120.5'), missingFees: 1 },
      gaps: ['The effect of one line on your total is unknown. The sums leave it out'],
    })).rows[0]!.title;
    expect(unpaid).toBe('I can’t tell from the current account data. A network fee from that time isn’t known.');
    const gap = 'Your wallet transfers on Test aren’t listed';
    expect(asked('How much did I make this week?', () => ({ sums: sums('120.5'), gaps: [gap] })).rows[0]!.title).toBe(
      `I can’t tell from the current account data. ${gap}.`,
    );
    expect(says('Wie viel habe ich heute verdient?', [failed])).toBe('Deine bisherigen Trades können gerade nicht gelesen werden.');
  });

  it.each([
    'How much did I earn on ETH today?',
    'What was my result on ETH last week?',
    'How much would I earn today?',
    'How much can I earn this week?',
    'How much will I earn this week?',
    'What will my result be this week?',
    'How much am I going to make this week?',
    'How much can I make this week?',
    'Will I be up this week?',
    'How much might I realistically make this week?',
    'Can I end up profitable this week?',
    'What is my likely profit this week?',
    'What’s my target profit this week?',
    'How much do I make this week if I trade less?',
    'Wie viel könnte ich diese Woche verdienen?',
    'Wie viel werde ich diese Woche verdienen?',
    'What did I earn on my savings today?',
    'How much did I earn from referrals this week?',
    'How much did you earn today?',
    'What was my test result last week?',
  ])('leaves “%s” alone', (line) => {
    const { rows, asks } = asked(line, () => ({ sums: sums('120.5') }));
    expect(asks).toEqual([]);
    expect(rows.map((r) => r.title).join()).not.toMatch(/120|You (made|lost)/);
    expect(questionOf(line)?.intent).not.toBe('result');
  });
});

// Catches: "You lost $0.19" over a borrowed account that is $8,419 down, from the person's own account and without a word of it (seen on a walk).
it('says that an answer is about the own account while somebody else’s stands on the page', () => {
  const on = (as: 'person' | 'visitor', theirs: boolean) => (question: string) => {
    const plug = basePlug({
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      who: live(partial<import('../../plug.ts').Who>({ as })),
      account: live(partial<Account>({ equity: '7000', withdrawable: '6500' })),
      ...(theirs && {
        copy: partial<NonNullable<Plug['copy']>>({
          now: live<CopyNow>({
            at: 'read',
            found: partial<Found>({ address: null, at: 0, here: '1', dollars: '1', trades: [] }),
            asks: null,
            refused: null,
            made: null,
            visiting: true,
          }),
          desk: (plug: Plug) => ({ ...plug, mode: 'watching' as const }),
        }),
      }),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
    box.open(question);
    const row = box.read().rows[0];
    box.close();
    return `${row?.title} | ${row?.note}`;
  };
  for (const [question, own] of [
    ['How much did I lose?', 'Your own account: '],
    ['Wie viel habe ich verloren?', 'Dein eigenes Konto: '],
    ['How much is in my account?', 'Your own account: '],
    ['withdrawable', 'Your own account · '],
  ] as const) {
    const seen = on('person', true)(question);
    expect(seen, question).toContain(own);
    // Alone on the page there is nothing to mix it up with, and without an account there is none to speak of.
    expect(on('person', false)(question), question).not.toContain(own);
    expect(on('visitor', true)(question), question).not.toContain(own);
  }
});

// Catches: "What if everything falls 10%?" pressed under "This account: …" in Markets or Money, and the person's own account answering it.
it('answers a move for the account that somebody looks at, says whose it is, and never mixes in their own', () => {
  const falls = (change: Dec) =>
    vi.fn(() => ({ equity: null, change, openProfit: change, free: null, positions: [{ market: ETH.id, profit: change, ends: null }] }));
  const [mine, theirs] = [falls('-900'), falls('105')];
  const looked = partial<Plug>({
    mode: 'watching',
    positions: live([ethPos]),
    orders: live([]),
    holdings: live([]),
    account: live(partial<Account>({ equity: '7000' })),
    whatIf: theirs,
  });
  const looks = {
    account: live(partial<Account>({ equity: '1000' })),
    whatIf: mine,
    copy: partial<NonNullable<Plug['copy']>>({
      now: live<CopyNow>({
        at: 'read',
        found: partial<Found>({ address: null, at: 0, here: '1', dollars: '1', trades: [] }),
        asks: null,
        refused: null,
        made: null,
        visiting: true,
      }),
      desk: (plug: Plug) => ({ ...plug, ...looked }),
    }),
  };
  const row = answer('what if everything falls 10%', looks);
  expect(row?.title).toContain('105');
  expect(row?.note).toMatch(/^This account: /);
  expect(mine).not.toHaveBeenCalled();
  const own = answer('what if everything falls 10%', { account: looks.account, whatIf: mine });
  expect(own?.title).toContain('900');
  expect(own?.note).not.toContain('This account');
});

// Catches: "Sign in to see your positions and orders." under an answer about seven positions that stand right there (seen on the beta).
it('says of an account that somebody only looks at that it is one, and asks nobody to sign in for it', () => {
  const seen = (more: Partial<Plug>, typed?: string) =>
    missing(basePlug({ who: live(partial<import('../../plug.ts').Who>({ as: 'visitor' })), ...more }), typed);
  expect(seen({})).toEqual(['Sign in to see your positions and orders.']);
  expect(seen({}, ` 0x${'4f'.repeat(20)}`)).toEqual([]);
  expect(seen({ mode: 'watching', borrowed: partial<NonNullable<Plug['borrowed']>>({ address: null }) })).toEqual([
    'This is a borrowed account. You can look at it, not trade it.',
  ]);
});

// Catches: "No matches" for "close everything" or "long eth risk $100 stop 2%" on the desk of a borrowed account (seen on the beta).
it('leads the words for an order on a borrowed account’s desk to where an own one can be sent, and sends none itself', () => {
  const went: unknown[] = [];
  const first = (text: string, as: 'visitor' | 'person') => {
    const box = new Command(
      basePlug({
        mode: 'watching',
        borrowed: partial<NonNullable<Plug['borrowed']>>({ address: null }),
        who: live(partial<import('../../plug.ts').Who>({ as })),
        say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      }),
      { here: () => ETH.id, open: () => undefined, visit: (to) => void went.push(to) },
    );
    box.open(text);
    const rows = box.read().rows;
    if (as === 'visitor' && rows[0]) box.run(rows[0]);
    box.close();
    return rows.map((r) => [r.id, r.note]);
  };
  for (const line of ['close everything', 'long eth risk $100 stop 2%', 'stop on everything 5%', 'daily limit $500', 'cancel all orders']) {
    expect([line, first(line, 'visitor')]).toEqual([line, [['do:in', 'A new account starts with a copy of this one.']]]);
    expect([line, first(line, 'person')]).toEqual([line, [['step:mine', 'Then your own orders can be sent.']]]);
  }
  expect(went).toEqual(Array(5).fill({ room: 'door' }));
  expect(first('qwertz', 'visitor')).toEqual([]);
});

// Catches: "Yes. You have no open trades or orders right now." while Money says "$8,000 short", because Home was speaking of today's loss,
// or had been told "Later" (both seen on the beta).
it('says no while Money says the safe money is short, whatever Home speaks of, and offers what Money offers', () => {
  const draft = { do: 'move', asset: 'USDC', amount: '6831.333', from: 'trading', to: 'wallet' } as const;
  const short = {
    target: '8000',
    outsideSafe: '0',
    shortfall: '8000',
    inTransitToSafe: '0',
    moveOffer: { amount: draft.amount, fee: '1', arrives: '6830.333', draft, coversAll: false },
  } satisfies Partial<SafeMoneyStatus>;
  const loss = {
    moment: 'day',
    words: 'You’ve lost $239.21 since 08:00 with no daily limit.',
    button: 'Set $325 limit',
    press: { open: 'day-limit', most: '325' },
    until: null,
  };
  const [money, visit] = [vi.fn(), vi.fn()];
  const ask = (question: string, status: Partial<SafeMoneyStatus>, line: unknown = null, more: Partial<Plug> = {}, rooms = false) => {
    const plug = basePlug({
      positions: live([]),
      orders: live([]),
      dangers: live([]),
      holds: live([]),
      money: partial<NonNullable<Plug['money']>>({ moves: live([]) }),
      safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status: live(partial<SafeMoneyStatus>(status)) }),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(line as never) }),
      walkAway: live(partial<Leaving>({ walk: { is: 'go', words: 'You can go', line: '', fix: null } })),
      ...more,
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, money, ...(rooms ? { visit } : {}) }, { now: () => 5 });
    box.open(question);
    const row = box.read().rows[0]!;
    if (row.acts?.[0]) box.run(row);
    box.close();
    return [row.title, row.acts?.map((one) => one.title)];
  };
  const no = ['No. Your safe money is $8,000 short.', ['Move $6,831.33']];
  const nein = ['Nein. Deinem sicheren Geld fehlen 8.000 USD.', ['6.831,33 USD verschieben']];
  const old = { moment: 'leave', words: 'Your trades can’t be read.', button: null, press: null, until: null, unread: true };
  for (const line of [null, loss, old, { ...loss, press: null, until: 1 }]) {
    for (const question of ['Am I safe?', 'Can I sleep?']) expect(ask(question, short, line), question).toEqual(no);
    expect(ask('Bin ich sicher?', short, line)).toEqual(nein);
  }
  // The same words in German when Home does speak of it.
  const own = { moment: 'start', urgency: 'safe-money', words: 'Your safe money is $8,000 short. Move it?', until: null, press: draft };
  expect(ask('Bin ich sicher?', short, { ...own, button: 'Move $6,831.33' })).toEqual(nein);
  expect(ask('Am I safe?', short, { ...own, button: 'Move $6,831.33' })).toEqual(no);
  // Exactly what Money offers, through the same review.
  expect(new Set(money.mock.calls.map(([one]) => JSON.stringify(one)))).toEqual(new Set([JSON.stringify(draft)]));
  // Money has nothing to offer: still a no. And what is on its way is said.
  expect(ask('Am I safe?', { ...short, moveOffer: null })).toEqual([no[0], []]);
  // Where Money can be opened, that is the one thing to press.
  const nothing = { ...short, moveOffer: null };
  expect(ask('Am I safe?', nothing, null, {}, true)).toEqual([no[0], ['Show safe money']]);
  expect(ask('Bin ich sicher?', nothing, null, {}, true)).toEqual([nein[0], ['Sicheres Geld zeigen']]);
  expect(visit.mock.calls).toEqual([[{ room: 'money', part: 'safe' }], [{ room: 'money', part: 'safe' }]]);
  expect(ask('Am I safe?', { ...short, shortfall: '0.001', inTransitToSafe: '2500', moveOffer: null })[0]).toBe(
    'No. Your safe money is $0.01 short, with $2,500 already on its way.',
  );
  // The check of the open trades passed, and that alone is no yes either.
  const covered = { positions: live([ethPos]) };
  expect(ask('Can I sleep?', short, null, covered)).toEqual(no);
  // A trade in danger comes first.
  const bare = {
    positions: live([{ ...ethPos, stop: null }]),
    dangers: live([partial<Danger>({ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: null, fix: null })]),
  };
  expect(ask('Am I safe?', short, null, bare)[0]).toMatch(/^No\. .*ETH/);
  // What Money doesn't call short is no reason for a no.
  const whole = { ...short, outsideSafe: '8000', shortfall: '0', moveOffer: null };
  expect(ask('Am I safe?', whole, loss)[0]).toBe('Yes. You have no open trades or orders right now.');
  expect(ask('Am I safe?', { target: null, shortfall: null, moveOffer: null })[0]).toBe(
    'Yes. You have no open trades or orders right now.',
  );
});

// Catches: "No. Your safe money is $9,950 short." with nothing to press, because any withdrawal brings a trade's forced close nearer
// (seen on the beta, intafaced#19106). And the offer standing there while the check of the open trades doesn't pass.
it('offers whoever asks what can still leave trading, and says what that does', () => {
  const draft = { do: 'move', asset: 'USDC', amount: '5200', from: 'trading', to: 'wallet' } as const;
  const spare = vi.fn(() => ({ amount: draft.amount, fee: '1', arrives: '5199', draft, coversAll: false }));
  const money = vi.fn();
  const ask = (question: string, is: 'go' | 'cant tell') => {
    const plug = basePlug({
      positions: live([ethPos]),
      orders: live([]),
      dangers: live([]),
      holds: live([]),
      money: partial<NonNullable<Plug['money']>>({ moves: live([]) }),
      safeMoney: partial<NonNullable<Plug['safeMoney']>>({
        status: live(
          partial<SafeMoneyStatus>({ target: '9950', outsideSafe: '0', shortfall: '9950', inTransitToSafe: '0', moveOffer: null }),
        ),
        spare,
      }),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      walkAway: live(partial<Leaving>({ walk: { is, words: '', line: 'x', fix: null } })),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, money, visit: vi.fn() }, { now: () => 5 });
    box.open(question);
    const row = box.read().rows[0]!;
    if (row.acts?.[0]) box.run(row);
    box.close();
    return [row.title, row.acts?.map((one) => one.title)];
  };
  expect(ask('Am I safe?', 'cant tell')).toEqual(['No. Your safe money is $9,950 short.', ['Show safe money']]);
  expect(spare).not.toHaveBeenCalled();
  expect(money).not.toHaveBeenCalled();
  expect(ask('Am I safe?', 'go')).toEqual([
    'No. Your safe money is $9,950 short. Moving $5,200 out leaves less money behind your trades, but every stop still holds.',
    ['Move $5,200'],
  ]);
  expect(ask('Bin ich sicher?', 'go')).toEqual([
    'Nein. Deinem sicheren Geld fehlen 9.950 USD. 5.200 USD herauszunehmen lässt weniger Geld hinter deinen Trades, aber jeder Stopp hält noch.',
    ['5.200 USD verschieben'],
  ]);
  expect(money.mock.calls).toEqual([[draft], [draft]]);
});

// Catches: an expired, unread or changed safe-money offer opening a different move under an old button.
it('only offers the current safe-money move, and never an external send or an unbounded amount', () => {
  const draft = { do: 'move', asset: 'USDC', amount: '8000', from: 'trading', to: 'wallet' } as const;
  const offer: import('../../plug/lines.ts').Line = {
    id: 'safe-shortfall',
    moment: 'start',
    urgency: 'safe-money',
    words: 'Your $8,000 safe money is still in trading.',
    button: 'Move $8,000',
    press: draft,
    until: null,
    stake: '8000',
  };
  let shown = offer;
  const money = vi.fn();
  const plug = basePlug({
    money: partial<NonNullable<Plug['money']>>({ moves: live([]) }),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: { ...live(shown), read: () => live(shown).read() } }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, money });
  box.open('Am I safe?');
  const before = box.read().rows[0]!;
  expect(before.acts?.[0]?.title).toBe('Move $8,000');
  shown = { ...offer, press: { ...draft, amount: '400' }, button: 'Move $400' };
  box.run(before);
  expect(money).not.toHaveBeenCalled();
  for (const change of [
    { unread: true },
    { until: 1 },
    { press: null, button: null },
    { press: { ...draft, amount: 'all' } },
    { press: { ...draft, amount: '0' } },
    { press: { ...draft, do: 'send', to: 'elsewhere' } },
  ] as const) {
    shown = { ...offer, ...change };
    box.type('Can I sleep?');
    expect(box.read().acts).toHaveLength(0);
    if ('unread' in change || 'until' in change) expect(box.read().rows[0]?.title).toContain('can’t tell');
    else expect(box.read().rows[0]?.title).toBe('No. Your $8,000 safe money is still in trading.');
    box.type('Am I safe?');
  }
  box.close();
});

// Catches: one trade without a stop named as if it were the only one, a shortfall without the bill and its day, and a question for advice that reads as
// if nobody had understood it.
it('names every trade without a full stop, the bill that is due first, and gives no advice', () => {
  const trade = (market: string) =>
      partial<Position>({ market, side: 'long', size: '1', mark: '100', profit: '0', guardsRead: 'known', stop: null }),
    said = (text: string, facts: Omit<QuestionFacts, 'now'>) => sentence(answerQuestion(questionOf(text)!, { now: 1, ...facts }));
  expect(said('where are my stops', { positions: [trade('ETH-PERP'), trade('BTC-PERP'), trade('SOL-PERP')] })).toBe(
    'ETH, BTC and SOL have no stop loss.',
  );
  expect(said('where are my stops', { positions: [trade('ETH-PERP')] })).toBe('ETH has no stop loss.');
  const next = { name: 'Rent', amount: '9500', days: 7 };
  expect(said('what bills are due', { cover: { short: '9500', through: null, next } })).toBe(
    'Money outside trading is $9,500 short for your bills. Next: Rent, $9,500, due in 7 days.',
  );
  // The card of a trade names another sum for the same rent: each says what it counts, and here is how much of it can leave.
  const safe = partial<NonNullable<QuestionFacts['safe']>>({
    moveOffer: partial<NonNullable<NonNullable<QuestionFacts['safe']>['moveOffer']>>({ amount: '8498.83' }),
  });
  expect(said('can i pay my rent', { cover: { short: '9500', through: null, next }, safe })).toBe(
    'Money outside trading is $9,500 short for your bills. You can move $8,498.83 out now. Next: Rent, $9,500, due in 7 days.',
  );
  expect(said('when is my rent due', { cover: { short: '0', through: '8 Jan 2027', next: { ...next, days: -1 } } })).toBe(
    'Money outside trading covers the bills you entered through 8 Jan 2027. Next: Rent, $9,500, overdue.',
  );
  expect(said('should i buy btc?', {})).toBe('Nobody can tell you that. We give no advice on what to buy or sell.');
});

// Catches: "No. You’ve lost $111,892.53 today with no daily limit." to somebody who has just closed everything, or whose trades all have a stop
// (seen on the beta).
it('says what can still hurt, and not what today already cost', () => {
  const now = 1,
    safe = questionOf('Am I safe?')!,
    said = (facts: Omit<QuestionFacts, 'now'>) => sentence(answerQuestion(safe, { now, ...facts }));
  const offer = {
    moment: 'day',
    words: 'You’ve lost $108,550 today with no daily limit.',
    button: 'Set $61,900 limit',
    press: { open: 'day-limit', most: '61900' },
    until: null,
  } satisfies QuestionFacts['line'];
  expect(said({ line: offer, positions: [], orders: [], dangers: [], clearBook: true, allCash: true })).toBe(
    'Yes. Nothing is invested now, so price drops can’t lower your dollars.',
  );
  // Spot coins held or unread holdings: never claim nothing is invested.
  expect(said({ line: offer, positions: [], orders: [], dangers: [], clearBook: true, allCash: false })).toBe(
    'Yes. You have no open trades or orders right now.',
  );
  const spotPlug = basePlug({
    positions: live([]),
    orders: live([]),
    dangers: live([]),
    holds: live([]),
    holdings: live([{ asset: 'BTC', name: 'Bitcoin', amount: '0.5', price: '90000', value: '45000', change24h: '0', where: 'wallet' }]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
  });
  const spotBox = new Command(spotPlug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
  spotBox.open('Am I safe?');
  expect(spotBox.read().rows[0]?.title).toBe('Yes. You have no open trades or orders right now.');
  expect(spotBox.read().rows[0]?.title).not.toContain('Nothing is invested');
  spotBox.close();

  // Vault gap or unread wallet gap: never claim nothing is invested when money is uncounted or unread.
  for (const gap of [
    {
      id: 'vault-USDC',
      where: 'trading' as const,
      words: '500 USDC in vaults at the exchange isn’t counted',
      asset: 'USDC',
      amount: '500',
      since: 0,
    },
    {
      id: 'wallet-Arbitrum',
      where: 'wallet' as const,
      words: 'Your wallet on Arbitrum couldn’t be read',
      asset: null,
      amount: null,
      since: 0,
    },
  ]) {
    const gapPlug = basePlug({
      positions: live([]),
      orders: live([]),
      dangers: live([]),
      holds: live([]),
      holdings: live([]),
      money: partial<NonNullable<Plug['money']>>({
        gaps: live([gap]),
        moves: live([]),
        places: live([]),
        ways: live([]),
        people: live([]),
        statements: live([]),
        mayLeave: live('0'),
      }),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    });
    const gapBox = new Command(gapPlug, { here: () => ETH.id, open: () => undefined, prepareStop: vi.fn() });
    gapBox.open('Am I safe?');
    expect(gapBox.read().rows[0]?.title, gap.id).toBe('Yes. You have no open trades or orders right now.');
    expect(gapBox.read().rows[0]?.title, gap.id).not.toContain('Nothing is invested');
    gapBox.close();
  }

  // A limit-price stop is flagged as kind:'no stop' danger, yet coverOf(pos) is 'whole': keep the danger's real reason, never claim no stop loss.
  const limitStopPos = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '0.2',
    entry: '90000',
    mark: '90000',
    stop: partial<Exit>({ orderId: 's1', trigger: '85000', result: null, open: null }),
    guardsRead: 'known',
  });
  const limitDanger = partial<Danger>({
    kind: 'no stop',
    market: 'BTC-PERP',
    words: 'BTC stop is a limit order, so a fast move can jump over it.',
    cost: '1000',
    fix: null,
  });
  const limitReplyEn = answerQuestion(questionOf('Am I safe?')!, {
    now: 1,
    positions: [limitStopPos],
    orders: [],
    dangers: [limitDanger],
  });
  expect(sentence(limitReplyEn)).toBe('No. BTC stop is a limit order, so a fast move can jump over it.');
  expect(limitReplyEn.todo).toBe('Check this trade');
  const limitReplyDe = answerQuestion(questionOf('Bin ich sicher?')!, {
    now: 1,
    positions: [limitStopPos],
    orders: [],
    dangers: [limitDanger],
  });
  expect(sentence(limitReplyDe)).toBe('Nein. BTC stop is a limit order, so a fast move can jump over it.');
  expect(limitReplyDe.todo).toBe('Position prüfen');
  const stop = (market: string, cost: string) => partial<Danger>({ kind: 'stop', market, cost });
  const walk = partial<Walk>({ is: 'go', covered: true });
  const both = ['BTC-PERP', 'ETH-PERP'].map((market) =>
    partial<Position>({
      market,
      side: 'long',
      size: '1',
      mark: '100',
      profit: '0',
      guardsRead: 'known',
      stop: partial<Exit>({ orderId: market, trigger: '90', result: null, open: null }),
    }),
  );
  expect(said({ line: offer, positions: both, orders: [], dangers: [stop('BTC-PERP', '96057.28'), stop('ETH-PERP', '71000')], walk })).toBe(
    'If both stop losses are hit, your account drops by about $167,057.28 from here. A sudden jump can cost more.',
  );
  const reached = { ...offer, words: 'You’ve lost $62,000 today, past your $61,900 limit.', button: 'OK', press: null };
  expect(said({ line: reached, positions: both, orders: [], walk })).toBe('No. You’ve lost $62,000 today, past your $61,900 limit.');
});

// Catches: "Forget that I use this" on Enter beside "If both stops are hit, …", once an earlier answer had been followed (seen on the beta).
it('offers nothing to press beside an answer that leads nowhere', () => {
  const seen = partial<Seen>({
    plug: basePlug(),
    mine: partial<Seen['mine']>({ points: () => 3 }),
    host: { here: () => null, open: () => undefined },
  });
  const of = (id: string) => actsOf(seen, partial<Row>({ id, thing: { is: 'step' }, acts: [] })).map((one) => one.id);
  expect(of('question')).toEqual([]);
  expect(of('do:other')).toContain('forget');
});

// Catches: "Am I safe?" naming the smaller of two trades without a stop, because the exchange listed it first (met on the beta).
it('names the trade without a stop that would cost most, whatever the exchange lists first', () => {
  const trade = (market: string, size: string, mark: string) =>
    partial<Position>({
      market,
      side: 'long',
      size,
      entry: mark,
      mark,
      margin: '5000',
      marginMode: 'cross',
      liquidation: null,
      stop: null,
      target: null,
      guardsRead: 'known',
    });
  const btc = trade('BTC-PERP', '50', '49000');
  const eth = trade('ETH-PERP', '2500', '1560');
  const stopAt = (market: string, stop: string) => ({ do: 'protect', market, stop, target: 'keep' }) as const;
  const danger = (market: string, stop: string) =>
    partial<Danger>({ kind: 'no stop', market, words: `${market} has no stop.`, cost: '1250000', fix: stopAt(market, stop) });
  const facts = {
    now: 1,
    line: null,
    positions: [btc, eth],
    orders: [],
    dangers: [danger('BTC-PERP', '47530'), danger('ETH-PERP', '1528.8')],
    walk: partial<Walk>({ is: 'not yet', line: 'BTC has no stop. One more thing is missing.', fix: stopAt('BTC-PERP', '47530') }),
    equity: '1250000',
    backingEquity: { 'BTC-PERP': '1250000', 'ETH-PERP': '1250000' },
    worstDay: { 'BTC-PERP': { down: '0.2106', up: null }, 'ETH-PERP': { down: '0.1865', up: null } },
  };
  const first = answerQuestion(questionOf('Am I safe?')!, facts);
  // 0.1865 × 3,900,000 + 0.2106 × 2,450,000
  expect(sentence(first)).toBe('No. ETH and BTC have no stop loss; each one’s worst day this year would cost $1,243,320 together.');
  expect([first.market, first.todo]).toEqual(['ETH-PERP', 'Set stop loss for ETH']);
  expect(sentence(answerQuestion(questionOf('Bin ich sicher?')!, facts))).toContain(
    'Dein ETH-Kauf hat keinen Stop-Loss bei Kursfall. Möchtest du einen?',
  );
  // ETH's past is still on its way: the answer names it from the start and doesn't go from BTC to ETH under somebody's Enter.
  const { 'BTC-PERP': btcOnly } = facts.worstDay;
  expect(answerQuestion(questionOf('Am I safe?')!, { ...facts, worstDay: { 'BTC-PERP': btcOnly } }).market).toBe('ETH-PERP');
  // The walk is still on its way: the dangers name the same trade, in the same words.
  const { walk: _walk, ...early } = facts;
  expect(sentence(answerQuestion(questionOf('Am I safe?')!, early))).toBe(sentence(first));
  expect(answerQuestion(questionOf('Am I safe?')!, early).market).toBe('ETH-PERP');
  // Nothing can be offered for ETH: then the one that can be repaired is named.
  const closed = {
    ...facts,
    dangers: [facts.dangers[0]!, partial<Danger>({ kind: 'no stop', market: 'ETH-PERP', cost: '1250000', fix: null })],
  };
  expect(answerQuestion(questionOf('Am I safe?')!, closed).market).toBe('BTC-PERP');
});

// Catches: proactive silence on a non-liquidating bare trade (no_stop_prod_wd_liq) reading as "protected" when somebody asks "Am I safe?".
it('still reports a bare trade and its worst-day cost to "Am I safe?" when proactive one-line is silent', () => {
  const safe = questionOf('Am I safe?')!;
  const safeDe = questionOf('Bin ich sicher?')!;
  const bare = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '0.2',
    entry: '90000',
    mark: '90000',
    value: '18000',
    margin: '5000',
    marginMode: 'cross',
    liquidation: '66600',
    room: '0.26',
    stop: null,
    target: null,
    guardsRead: 'known',
  });
  const reply = answerQuestion(safe, {
    now: 1,
    line: null,
    positions: [bare],
    orders: [],
    dangers: [partial<Danger>({ kind: 'no stop', market: 'BTC-PERP', words: 'BTC has no stop.', cost: '4189.41' })],
    walk: partial<Walk>({
      is: 'not yet',
      line: 'BTC has no stop.',
      fix: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
    }),
    equity: '10000',
    backingEquity: { 'BTC-PERP': '10000' },
    worstDay: { 'BTC-PERP': { down: '0.14', up: '0.12' } },
  });
  expect(reply.is).toBe('no');
  expect(sentence(reply)).toBe('No. Your BTC trade has no stop loss; this year’s worst drop would cost $2,520. Want one?');

  const speakingReply = answerQuestion(safeDe, {
    now: 1,
    line: {
      moment: 'leave',
      market: 'BTC-PERP',
      words: 'BTC’s worst day this year would close your trade, costing $2,520.',
      button: 'Set stop loss',
      until: null,
    },
    positions: [bare],
    orders: [],
    dangers: [],
  });
  expect(speakingReply.is).toBe('no');
  expect(sentence(speakingReply)).toBe('Nein. Dein BTC-Kauf hat keinen Stop-Loss bei Kursfall. Möchtest du einen?');
});

// Catches: command-line "Allow alerts on this device" opening a non-existent person form ("This can’t be done here.") instead of running tell-me-by directly and prompting on push_needs_code.
it('runs Allow alerts on this device directly from command line and handles 6-digit code confirmation', async () => {
  const calls: unknown[] = [];
  const hostPerson = vi.fn();
  const plug = basePlug({
    person: partial<NonNullable<Plug['person']>>({
      me: { read: () => ({ is: 'loading' }), watch: () => () => {} },
      standing: { read: () => ({ is: 'loading' }), watch: () => () => {} },
      devices: { read: () => ({ is: 'loading' }), watch: () => () => {} },
      security: { read: () => ({ is: 'loading' }), watch: () => () => {} },
      can: (what) => what === 'tell me by',
      before: () => ({ takes: [], refused: null }),
      do: async (order) => {
        calls.push(order);
        if (order.do === 'tell me by' && order.to === 'this-device') {
          return { result: 'refused', code: 'push_needs_code', words: 'Type the 6-digit code from the notification.' };
        }
        return { result: 'done', words: 'Alerts are on for this device.' };
      },
      telling: live({
        ways: [{ way: 'push', state: 'not set up', to: null, here: false, words: 'Not set up yet.' }],
        about: [],
      }),
    }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined, person: hostPerson });
  box.open('Allow alerts on this device');
  const row = box.read().rows.find((r) => r.title === 'Allow alerts on this device');
  expect(row).toBeDefined();
  box.run(row!);
  await Promise.resolve();
  await Promise.resolve();
  expect(hostPerson).not.toHaveBeenCalled();
  expect(calls).toEqual([{ do: 'tell me by', way: 'push', to: 'this-device' }]);
  const ask = box.read().ask?.ask;
  expect(ask?.title).toBe('Confirm alerts on this device');
  const bad = ask?.done({ code: '12' });
  expect(bad).toEqual({ field: 'code', words: 'Type the 6-digit code.' });
  const next = ask?.done({ code: '482913' });
  expect(next && 'to' in next && next.to).toBe('work');
  if (next && 'to' in next && next.to === 'work') {
    const done = await next.run();
    expect(done).toEqual({ to: 'told', words: 'Alerts are on for this device.', good: true });
  }
  expect(calls).toEqual([
    { do: 'tell me by', way: 'push', to: 'this-device' },
    { do: 'tell me by', way: 'push', to: '482913' },
  ]);
  box.close();
});

// Catches: "Am I safe?" offering two trades on the same money a wide stop each, and still saying "No" once both are set.
it('offers the tested stop on "Am I safe?" while another trade shares the money, and the wide one for a trade alone', () => {
  const fix = { do: 'protect', market: ETH.id, stop: '1480', target: 'keep' } as const;
  const bare: Position = { ...ethPos, marginMode: 'cross', mark: '1500', entry: '1500', liquidation: '1000', room: '0.3333', stop: null };
  const offered = (all: Position[]) => {
    const prepareStop = vi.fn();
    const plug = basePlug({
      positions: live(all.map((one) => ({ ...one, guardsRead: 'known' as const }))),
      dangers: live([{ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix }]),
      lines: partial<NonNullable<Plug['lines']>>({
        on: true,
        now: live(null),
        worstDay: live({ [ETH.id]: { down: '0.20', up: '0.24' }, 'BTC-PERP': { down: null, up: null } }),
      }),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop });
    box.open('Am I safe?');
    box.run(box.read().rows[0]!);
    box.close();
    return prepareStop.mock.calls[0]?.[0].press;
  };
  expect(offered([bare])).toEqual({ ...fix, stop: '1350' });
  expect(offered([bare, { ...bare, market: 'BTC-PERP' }])).toEqual(fix);
});

// Catches: "No. BTC has no stop." as a dead end for a very large trade: no amount, no reason, and an Enter that does nothing.
it('says what a trade too large for one order needs, and Enter shows it instead of offering one stop', () => {
  const [open, prepareStop] = [vi.fn(), vi.fn()];
  const short: Position = { ...ethPos, market: 'BTC-PERP', side: 'short', size: '922.6', mark: '49000', entry: '49000', stop: null };
  // Home speaks of something else, which says nothing about this trade
  const line = { moment: 'win', words: 'You made $300 today.', button: null, press: null, until: null, stake: '0', id: 'win' } as const;
  const plug = basePlug({
    positions: live([{ ...short, liquidation: '90000', guardsRead: 'known' as const }]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({
      on: true,
      now: live(partial<import('../../plug/lines.ts').Line>(line)),
      worstDay: live({ 'BTC-PERP': { down: '0.20', up: '0.20' } }),
    }),
    walkAway: live(
      partial<Leaving>({
        walk: partial<Walk>({
          is: 'not yet',
          line: 'BTC has no stop.',
          fix: null,
          split: { market: 'BTC-PERP', parts: 2, each: '461.3' },
          named: { 'BTC-PERP': '53000' },
        }),
      }),
    ),
  });
  const box = new Command(plug, { here: () => ETH.id, open, prepareStop });
  box.open('Am I safe?');
  const [row] = box.read().rows;
  expect(row!.title).toMatch(
    /^No\. Your BTC trade has no stop loss; this year’s worst rise would cost \$[\d,]+(\.\d\d)?\. It is too large/,
  );
  expect(row!.title).toContain('It is too large for one order, so it needs 2 stop losses of 461.3 BTC each.');
  expect(row!.acts?.[0]?.title).toBe('Show BTC');
  box.run(row);
  expect(open).toHaveBeenCalledWith('BTC-PERP');
  expect(prepareStop).not.toHaveBeenCalled();
  box.close();
});

// Catches: "No. BTC has no stop." as the whole answer where no stop can be named: no amount, no button, and an Enter that does nothing.
it('names what a trade can cost and shows it where no stop can be offered', () => {
  const [open, prepareStop] = [vi.fn(), vi.fn()];
  const short: Position = { ...ethPos, market: 'BTC-PERP', side: 'short', size: '421.2', mark: '49000', entry: '46000', stop: null };
  const plug = basePlug({
    positions: live([{ ...short, liquidation: '56000', guardsRead: 'known' as const }]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null), worstDay: live({ 'BTC-PERP': { down: '0.20', up: '0.10' } }) }),
    walkAway: live(
      partial<Leaving>({ walk: partial<Walk>({ is: 'not yet', line: 'BTC has no stop. One more thing is missing.', fix: null }) }),
    ),
  });
  const box = new Command(plug, { here: () => ETH.id, open, prepareStop });
  box.open('Am I safe?');
  const [row] = box.read().rows;
  expect(row!.title).toMatch(/^No\. Your BTC trade has no stop loss; this year’s worst rise would cost \$2,063,880\.$/);
  expect(row!.acts?.[0]?.title).toBe('Show BTC');
  box.run(row);
  expect(open).toHaveBeenCalledWith('BTC-PERP');
  expect(prepareStop).not.toHaveBeenCalled();
  box.close();
});

// Catches: "Your trading account is worth $9,237.4583199574", and a sum to withdraw that is a cent more than there is.
it('says a balance in cents, and never more than can leave', () => {
  const facts = { now: 0, equity: '9237.4583199574', withdrawable: '9236.2199' };
  const says = (line: string, more: Partial<QuestionFacts> = {}) => sentence(answerQuestion(questionOf(line)!, { ...facts, ...more }));
  expect(says('how much do I have')).toBe('Your trading account is worth $9,237.46.');
  expect(says('how much do I have', { equity: '-3.456' })).toBe('Your trading account is worth −$3.46.');
  expect(says('how much can I withdraw')).toBe('You can withdraw $9,236.21 now.');
});

// Catches: "$2,500.5" for $2,500.50, because the text is read as a number again after its last digit was filled up (#19786).
it.each([
  ['2500.5', '$2,500.50', '$2,500.50', '2.500,50 USD', '2.500,50 USD'],
  ['2500.05', '$2,500.05', '$2,500.05', '2.500,05 USD', '2.500,05 USD'],
  ['2500.501', '$2,500.51', '$2,500.50', '2.500,51 USD', '2.500,50 USD'],
  ['0.1', '$0.10', '$0.10', '0,10 USD', '0,10 USD'],
  ['1234567.9', '$1,234,567.90', '$1,234,567.90', '1.234.567,90 USD', '1.234.567,90 USD'],
  ['8000', '$8,000', '$8,000', '8.000 USD', '8.000 USD'],
  ['-12.3', '−$12.30', '−$12.30', '-12,30 USD', '-12,30 USD'],
])('writes %s with both digits of its cents, or with none', (x, ...said) => {
  expect([cents(x, false, 'ceil'), cents(x, false, 'floor'), cents(x, true, 'ceil'), cents(x, true, 'floor')]).toEqual(said);
});
it('says whole sentences with both digits of the cents', () => {
  const facts = {
    now: 0,
    withdrawable: '8694.5',
    safe: { explicitTarget: '9000', target: '9000', shortfall: '2500.5', inTransitToSafe: '0', moveOffer: null },
  };
  const says = (line: string) => sentence(answerQuestion(questionOf(line)!, facts));
  expect(says('Am I safe?')).toBe('No. Your safe money is $2,500.50 short.');
  expect(says('Bin ich sicher?')).toBe('Nein. Deinem sicheren Geld fehlen 2.500,50 USD.');
  expect(says('what can I withdraw?')).toBe('You can withdraw $8,694.50 now.');
  expect(says('wie viel kann ich abheben')).toBe('Du kannst jetzt 8.694,50 USD abheben.');
});

// Catches: a "No" about a stop that may fill too late, without what it can cost.
it('says what a trade on money of its own can cost at worst, where nothing we offer makes it safe', () => {
  const line =
    'In a crash the exchange can close the ETH trade before its stop loss does. The stop loss holds until 0.1% past its price. At worst you lose the $9.66 set aside for it.';
  const plug = basePlug({
    positions: live([
      { ...ethPos, stop: { orderId: 's', trigger: '1400', result: '-4', open: '-4', ahead: '-4' }, guardsRead: 'known' as const },
    ]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    walkAway: live(partial<Leaving>({ walk: partial<Walk>({ is: 'not yet', line, fix: null }) })),
  });
  const box = new Command(plug, { here: () => ETH.id, open: vi.fn(), prepareStop: vi.fn() });
  box.open('Am I safe?');
  expect(box.read().rows[0]!.title).toBe(
    'No. In a crash the exchange can close the ETH trade before its stop loss does. At worst you lose the $9.66 set aside for it.',
  );
  box.close();
});

// Catches: "Am I safe?" falling back to tight shield stops when the walk judge proved a wider joint stop set across shared-money trades.
it('offers the judge-verified shared-money stop on "Am I safe?" when walk.stops or lines.stops provides it', () => {
  const tightEth = { do: 'protect', market: ETH.id, stop: '1480', target: 'keep' } as const;
  const tightBtc = { do: 'protect', market: 'BTC-PERP', stop: '48500', target: 'keep' } as const;
  const bareEth: Position = {
    ...ethPos,
    marginMode: 'cross',
    size: '1',
    mark: '1500',
    entry: '1500',
    value: '1500',
    liquidation: '1000',
    room: '0.3333',
    stop: null,
  };
  const bareBtc: Position = {
    ...bareEth,
    market: 'BTC-PERP',
    size: '0.02',
    mark: '50000',
    entry: '50000',
    value: '1000',
    liquidation: '40000',
    room: '0.2',
  };
  const both = [bareEth, bareBtc].map((one) => ({ ...one, guardsRead: 'known' as const }));
  const runAsk = (more: Partial<Plug>) => {
    const prepareStop = vi.fn();
    const plug = basePlug({
      positions: live(both),
      dangers: live([
        { kind: 'no stop', market: 'BTC-PERP', words: 'BTC has no stop.', cost: '200', fix: tightBtc },
        { kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix: tightEth },
      ]),
      lines: partial<NonNullable<Plug['lines']>>({
        on: true,
        now: live(null),
        worstDay: live({ [ETH.id]: { down: '0.20', up: '0.24' }, 'BTC-PERP': { down: '0.20', up: '0.20' } }),
      }),
      ...more,
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop });
    box.open('Am I safe?');
    box.run(box.read().rows[0]!);
    box.close();
    return prepareStop.mock.calls[0]?.[0].press;
  };
  // Even when walk.fix names BTC first, dearest picks ETH ($300 > $200) and stopOf offers walk.stops[ETH] (not tight 1480).
  expect(
    runAsk({
      walkAway: live(
        partial<Leaving>({
          walk: partial<Walk>({
            is: 'not yet',
            line: 'BTC has no stop. One more thing is missing.',
            fix: { do: 'protect', market: 'BTC-PERP', stop: '45200', target: 'keep' },
            stops: { 'BTC-PERP': '45200', [ETH.id]: '1368.5' },
          }),
        }),
      ),
    }),
  ).toEqual({ do: 'protect', market: ETH.id, stop: '1368.5', target: 'keep' });

  // Also works via lines.stops before walkAway finishes loading.
  expect(
    runAsk({
      lines: partial<NonNullable<Plug['lines']>>({
        on: true,
        now: live(null),
        worstDay: live({ [ETH.id]: { down: '0.20', up: '0.24' }, 'BTC-PERP': { down: '0.20', up: '0.20' } }),
        stops: live({ [ETH.id]: '1368.5' }),
      }),
    }),
  ).toEqual({ do: 'protect', market: ETH.id, stop: '1368.5', target: 'keep' });
});

// Catches: "Am I safe?" proposing the old tight shield stop instead of min(0.5 × worst day, 0.85 × room) when worst day is readable.
it('prefills min(0.5 × worst day, 0.85 × room) on "Am I safe?" for long and short, and keeps fallback when worst day is unread', () => {
  const prepareStop = vi.fn();
  const tightLong = { do: 'protect', market: ETH.id, stop: '1480', target: 'keep' } as const;
  const longPos: Position = {
    ...ethPos,
    side: 'long',
    mark: '1500',
    entry: '1500',
    liquidation: '1000',
    room: '0.3333',
    stop: null,
    guardsRead: 'known',
  };
  const plugLong = basePlug({
    positions: live([longPos]),
    dangers: live([{ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix: tightLong }]),
    lines: partial<NonNullable<Plug['lines']>>({
      on: true,
      now: live(null),
      worstDay: live({ [ETH.id]: { down: '0.20', up: '0.24' } }),
    }),
  });
  const boxLong = new Command(plugLong, { here: () => ETH.id, open: () => undefined, prepareStop });
  boxLong.open('Am I safe?');
  boxLong.run(boxLong.read().rows[0]!);
  // 0.5 × 20% = 10% below 1500 = 1350 (well above liquidation 1000, not tight 1480).
  expect(prepareStop.mock.calls[0]?.[0]).toMatchObject({
    market: ETH.id,
    press: { do: 'protect', market: ETH.id, stop: '1350', target: 'keep' },
  });
  boxLong.close();

  // Short capped at 0.85 × room: mark 1500, liq 1650 (10% room), up 30% -> 1500 + 0.85 * 150 = 1627.5.
  const tightShort = { do: 'protect', market: ETH.id, stop: '1515', target: 'keep' } as const;
  const shortPos: Position = { ...longPos, side: 'short', liquidation: '1650', room: '0.1' };
  const plugShort = basePlug({
    positions: live([shortPos]),
    dangers: live([{ kind: 'no stop', market: ETH.id, words: 'ETH has no stop.', cost: '300', fix: tightShort }]),
    lines: partial<NonNullable<Plug['lines']>>({
      on: true,
      now: live(null),
      worstDay: live({ [ETH.id]: { down: '0.20', up: '0.30' } }),
    }),
  });
  const boxShort = new Command(plugShort, { here: () => ETH.id, open: () => undefined, prepareStop });
  boxShort.open('Am I safe?');
  boxShort.run(boxShort.read().rows[0]!);
  expect(prepareStop.mock.calls[1]?.[0]).toMatchObject({
    market: ETH.id,
    press: { do: 'protect', market: ETH.id, stop: '1627.5', target: 'keep' },
  });
  boxShort.close();
});

// Catches: offering a pause after a one-shot alert has already rung.
it.each(['watching', 'blind', 'paused', 'stopped', 'rang', 'ended', 'saving', 'leaving', 'unsure'] as const)(
  'offers pause or resume only when applicable (%s)',
  (state) => {
    const plug = basePlug({
      daily: partial<NonNullable<Plug['daily']>>({
        alerts: partial<NonNullable<Plug['daily']>['alerts']>({
          ...live({
            list: [
              {
                id: 'one',
                market: ETH.id,
                price: '1700',
                way: 'up' as const,
                note: null,
                again: false,
                until: null,
                state,
                why: null,
                rang: null,
              },
            ],
            watched: 'always' as const,
            room: null,
          }),
          ways: live([
            { id: 'here', state: 'on', words: 'In the app, on every page.' },
            { id: 'email', state: 'off', words: 'Not by email.' },
            { id: 'push', state: 'on', words: 'On your devices.' },
          ]),
          turn: vi.fn(async () => ({ done: true as const })),
        }),
        assets: live([]),
        lists: partial<NonNullable<Plug['daily']>['lists']>(live([])),
        inbox: partial<NonNullable<Plug['daily']>['inbox']>(live({ list: [], unread: 0 })),
        asset: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
        find: () => [],
      }),
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
    box.open('ETH alert');
    const row = box.read().rows.find((r) => r.id === 'alert:one');
    expect(row).toBeDefined();
    const pause = row?.acts?.find((a) => a.id === 'pause');
    if (state === 'watching' || state === 'blind') expect(pause?.title).toBe('Pause it');
    else if (state === 'paused' || state === 'stopped') expect(pause?.title).toBe('Go on ringing');
    else expect(pause).toBeUndefined();
    box.close();
  },
);

it('never offers price alerts on this device in the command list', () => {
  const plug = basePlug({
    daily: partial<NonNullable<Plug['daily']>>({
      alerts: partial<NonNullable<Plug['daily']>['alerts']>({
        ...live({ list: [], watched: 'always' as const, room: null }),
        ways: live([
          { id: 'here', state: 'on', words: 'In the app, on every page.' },
          { id: 'email', state: 'off', words: 'Not by email.' },
          { id: 'push', state: 'on', words: 'On your devices.' },
        ]),
        turn: vi.fn(async () => ({ done: true as const })),
      }),
      assets: live([]),
      lists: partial<NonNullable<Plug['daily']>['lists']>(live([])),
      inbox: partial<NonNullable<Plug['daily']>['inbox']>(live({ list: [], unread: 0 })),
      asset: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
      find: () => [],
    }),
  });
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
  box.open('Price alerts');
  const titles = box.read().rows.map((r) => r.title);
  expect(titles).toContain('Price alerts by email');
  expect(titles).not.toContain('Price alerts on this device');
  box.close();
});

// Catches: "Am I safe?" saying "No" when every trade has a stop and leaving nothing to press.
it('offers pulling stops closer with the new loss, or shrinking the heaviest trade when no stop set can hold, in "Am I safe?"', () => {
  const prepareStop = vi.fn();
  const review = vi.fn();
  const BTC = partial<Market>({ ...ETH, id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin' });
  const btcStop: Position = {
    ...ethPos,
    market: BTC.id,
    mark: '100',
    entry: '100',
    size: '1',
    value: '100',
    stop: { orderId: 's1', trigger: '90', result: '-10', open: '-10', ahead: '-10' },
    guardsRead: 'known',
  };
  const ethStop: Position = {
    ...ethPos,
    market: ETH.id,
    mark: '100',
    entry: '100',
    size: '1.5',
    value: '150',
    stop: { orderId: 's2', trigger: '89', result: '-16.5', open: '-16.5', ahead: '-16.5' },
    guardsRead: 'known',
  };

  // Case 1: pulling stops closer fixes the pot -> button shows the new loss and opens the prefilled stop editor.
  const plugTighten = basePlug({
    markets: live([ETH, BTC]),
    positions: live([btcStop, ethStop]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    walkAway: live({
      words: 'Not yet',
      stays: { stops: 2, targets: 0, orders: 0 },
      ends: 0,
      bare: [],
      fix: { do: 'protect', market: ETH.id, stop: '94.5', target: 'keep' },
      walk: {
        is: 'not yet',
        words: 'Not yet',
        line: 'If BTC and ETH leap against you together, the exchange can close you before the stops do.',
        fix: { do: 'protect', market: ETH.id, stop: '94.5', target: 'keep' },
        fixLoss: '412000',
        fixLossCount: 2,
        tighten: [{ market: ETH.id, stop: '94.5', loss: '240000' }],
      },
    }),
  });
  const box1 = new Command(plugTighten, { here: () => ETH.id, open: () => undefined, prepareStop, review });
  box1.open('Am I safe?');
  const row1 = box1.read().rows[0]!;
  expect(row1.title).toContain('If BTC and ETH leap against you together');
  expect(row1.acts?.[0]?.title).toBe('Move ETH stop (new loss $412,000 total)');
  box1.run(row1);
  expect(prepareStop).toHaveBeenCalledTimes(1);
  expect(prepareStop.mock.calls[0]?.[0]).toMatchObject({
    market: ETH.id,
    press: { do: 'protect', market: ETH.id, stop: '94.5', target: 'keep' },
  });
  box1.close();

  // Case 2: no set of stops can hold -> says so and offers shrinking the heaviest trade through the standard review.
  const plugShrink = basePlug({
    markets: live([ETH, BTC]),
    positions: live([btcStop, ethStop]),
    dangers: live([]),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    walkAway: live({
      words: 'Not yet',
      stays: { stops: 2, targets: 0, orders: 0 },
      ends: 0,
      bare: [],
      fix: { do: 'close', market: ETH.id, share: '0.4', kind: 'market' },
      walk: {
        is: 'not yet',
        words: 'Not yet',
        line: 'If BTC and ETH leap against you together, the exchange can close you before the stops do. Moving the stops closer isn’t enough.',
        fix: { do: 'close', market: ETH.id, share: '0.4', kind: 'market' },
      },
    }),
  });
  const box2 = new Command(plugShrink, { here: () => ETH.id, open: () => undefined, prepareStop, review });
  box2.open('Am I safe?');
  const row2 = box2.read().rows[0]!;
  expect(row2.title).toContain('Moving the stops closer isn’t enough');
  expect(row2.acts?.[0]?.title).toBe('Cut ETH by 40%');
  box2.run(row2);
  expect(review).toHaveBeenCalledWith({ do: 'close', market: ETH.id, share: '0.4', kind: 'market' });
  box2.close();
});

// Catches: Enter refused with "This just changed" because the loss on the button had moved by a dollar, which it does every few seconds.
it('opens the closer stop with one Enter while only its loss moves with the price, and not when the loss made a real step', async () => {
  const prepareStop = vi.fn();
  const safer = (fix: Extract<Draft, { do: 'protect' | 'close' }>, fixLoss?: string): Leaving => ({
    words: 'Not yet',
    stays: { stops: 1, targets: 0, orders: 0 },
    ends: 0,
    bare: [],
    fix,
    walk: {
      is: 'not yet',
      words: 'Not yet',
      line: 'The ETH stop holds until 6.4% past its price.',
      fix,
      ...(fixLoss ? { fixLoss, fixLossCount: 2 } : {}),
    },
  });
  const stopAt = (stop: string, loss: string) => safer({ do: 'protect', market: ETH.id, stop, target: 'keep' }, loss);
  const covered = {
    ...ethPos,
    stop: { orderId: 's', trigger: '1400', result: '-100', open: '-100', ahead: '-100' },
    guardsRead: 'known',
  } as Position;
  const pressed = async (before: Leaving, after: Leaving) => {
    const review = vi.fn();
    let now = before;
    const tell = new Set<() => void>();
    const plug = basePlug({
      positions: live([covered]),
      dangers: live([]),
      lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
      walkAway: { read: () => ({ is: 'known', value: now, at: 0 }), watch: (f) => (tell.add(f), () => tell.delete(f)) },
    });
    const box = new Command(plug, { here: () => ETH.id, open: () => undefined, prepareStop, review });
    prepareStop.mockClear();
    box.open('Am I safe?');
    now = after;
    for (const f of tell) f();
    await drawn();
    const row = box.read().rows[0]!;
    box.run(row);
    const { hint } = box.read();
    box.close();
    return { button: row.acts?.[0]?.title, stop: prepareStop.mock.calls[0]?.[0]?.press, cut: review.mock.calls[0]?.[0], hint };
  };
  expect(await pressed(stopAt('1500', '2553.4'), stopAt('1500.2', '2551.2'))).toMatchObject({
    button: 'Move ETH stop (new loss $2,552 total)',
    stop: { stop: '1500.2' },
  });
  const jumped = await pressed(stopAt('1500', '2691'), stopAt('1504', '2533'));
  expect(jumped).toMatchObject({
    button: 'Move ETH stop (new loss $2,533 total)',
    stop: undefined,
    hint: expect.stringContaining('just changed'),
  });
  // The same for the trade that has to be made smaller.
  const cut = (share: string) => safer({ do: 'close', market: ETH.id, share, kind: 'market' });
  expect(await pressed(cut('0.4012'), cut('0.4009'))).toMatchObject({ button: 'Cut ETH by 41%', cut: { share: '0.4009' } });
  expect(await pressed(cut('0.40'), cut('0.46'))).toMatchObject({
    button: 'Cut ETH by 46%',
    cut: undefined,
    hint: expect.stringContaining('just changed'),
  });
});

// Catches: "day limit 500" as the one proposal for an account of $1.3 million, and a proposal that today has already lost, which stops every new trade at once.
it('offers day limits that fit the account and leave something of today', () => {
  const says = (line: string, lost: string | null, more: Partial<Plug> = {}) => {
    const today = { lost, trades: null, until: 1 },
      rules = partial<Rules>({ dayLoss: { now: null, coming: null }, today, met: null });
    const box = new Command(
      basePlug({
        account: live(partial<Account>({ equity: '1309000', inTrading: '1309000' })),
        rest: partial<NonNullable<Plug['rest']>>({ rules: live(rules), before: () => ({ refused: null, takes: [] }) }),
        ...more,
      }),
      { here: () => ETH.id, open: () => undefined },
    );
    box.open(line);
    const { rows } = box.read(),
      typed = rows.find((r) => r.id === 'limit');
    return { is: typed?.off ?? typed?.note, next: rows.flatMap((r) => (r.thing.is === 'more' ? [`${r.title}: ${r.note}`] : [])) };
  };
  expect(says('daily limit', '0')).toEqual({
    is: 'How much may a day lose?',
    next: [
      'day limit 65,000: nothing lost today · 5% of your account',
      'day limit 32,000: nothing lost today · 2.4% of your account',
      'day limit 13,000: nothing lost today · 1% of your account',
    ],
  });
  expect(says('daily limit', '28000').next).toEqual([
    'day limit 65,000: 37,000 USDC left today · 5% of your account',
    'day limit 32,000: 4,000 USDC left today · 2.4% of your account',
  ]);
  // Today is worse than any of them: one that leaves a little more, never one that is passed.
  expect(says('daily limit', '113644.20').next).toEqual(['day limit 125,000: 11,355.80 USDC left today · 9.5% of your account']);
  // Somebody who types one that is passed reads what it does, and what would leave something.
  expect(says('day limit 500', '28000')).toMatchObject({ is: 'you lost 28,000 USDC today, so new trades would stop now' });
  expect(says('day limit 500', '28000').next).toHaveLength(2);
  expect(says('day limit 40000', '28000')).toEqual({ is: '12,000 USDC left today · 3.1% of your account', next: [] });
  // One dollar, or a thousand: no limit is prepared from a guess (#20693).
  const rules = partial<Rules>({ dayLoss: { now: null, coming: null }, today: { lost: '0', trades: null, until: 1 }, met: null }),
    box = new Command(basePlug({ rest: partial<NonNullable<Plug['rest']>>({ rules: live(rules) }) }), {
      here: () => ETH.id,
      open: () => undefined,
    });
  box.open();
  for (const line of ['day limit 1.000', 'stop me at 1.000', 'day limit 1.000 from tomorrow']) {
    box.type(line);
    expect(box.read().rows, line).toMatchObject([{ title: 'Check the number', off: 'Type 1 or 1000.' }]);
  }
  // Where the button of the sentence about such a day leads.
  for (const line of ['day limit 500 from tomorrow', 'day limit 500 tomorrow'])
    expect(says(line, '28000')).toEqual({
      is: expect.stringMatching(/^counts from .*, nothing changes today · under 0\.1% of your account$/),
      next: [],
    });
  expect(says('day limit tomorrow', '28000').is).toMatch(/^I don’t know/);
  // The title says when that is on their own clock: the day of a limit often begins on this very one (#20757).
  const night = new Date(2026, 11, 26, 3, 13).getTime(),
    until = new Date(2026, 11, 26, 8, 0).getTime(),
    early = partial<Rules>({ dayLoss: { now: null, coming: null }, today: { lost: '28000', trades: null, until }, met: null }),
    soon = new Command(
      basePlug({ rest: partial<NonNullable<Plug['rest']>>({ rules: live(early), before: () => ({ refused: null, takes: [] }) }) }),
      { here: () => ETH.id, open: () => undefined },
      { now: () => night },
    );
  soon.open('day limit 500 from tomorrow');
  expect(soon.read().rows.find((r) => r.id === 'limit')).toMatchObject({
    title: 'Day limit 500 USDC from 08:00',
    note: expect.stringMatching(/^counts from 08:00, /),
  });
  // Nobody guesses from an account, or from safe money, that can't be read.
  const unread = { is: 'How much may a day lose? Such as 500.', next: [] };
  expect(says('daily limit', '0', { account: live(partial<Account>({ equity: null })) })).toEqual(unread);
  const blind = live(partial<SafeMoneyStatus>({ configured: true, target: null }));
  expect(says('daily limit', '0', { safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status: blind }) })).toEqual(unread);
});

/** Everything here that takes something away, with the trades of the past beside it. */
const takesAway = (trades: Live<readonly Trade[]>): Plug => {
  const person = partial<NonNullable<Plug['person']>>({
    me: live(partial<Me>({ name: 'Nia', handle: 'nia', handleChanges: null, email: null, id: 'x' })),
    security: live(
      partial<Security>({
        ways: [],
        lock: { is: 'open' },
        idle: partial<Security['idle']>({ seconds: 0 }),
        mailWord: null,
      }),
    ),
    standing: live(partial<Standing>({ is: 'open', limits: [] })),
    devices: live(
      partial<Devices>({
        list: [partial<Devices['list'][number]>({ id: 'd1', name: 'Old phone', here: false, signedIn: true })],
        waiting: [],
      }),
    ),
    keys: live(partial<Keys>({ list: [partial<Keys['list'][number]>({ id: 'k1', name: 'Grid', starts: 'ab', over: null })] })),
    traders: live([
      partial<Trader>({ id: 'app', device: null }),
      partial<Trader>({ id: 'stops', device: null }),
      partial<Trader>({ id: 'd1.1', device: 'd1' }),
    ]),
    can: () => true,
    before: () => ({ takes: [], refused: null }),
  });
  return basePlug({
    trades,
    person,
    promise: partial<NonNullable<Plug['promise']>>({ now: live(partial<PromiseNow>({ trade: '10', times: 3, asked: null })) }),
    runs: partial<NonNullable<Plug['runs']>>({}),
    // The reader of trades refuses a sentence with "stop" in it that is no order.
    say: () => ({ draft: null, parts: [], problems: [{ field: 'market', words: 'Which market?', weight: 'stops' }], next: [] }),
  });
};
const ended = (id: string, closedAt: number): Trade =>
  partial<Trade>({
    id,
    market: ETH.id,
    side: 'long',
    size: '1',
    entry: '1500',
    exit: '1600',
    openedAt: 1,
    closedAt,
    result: '100',
    ended: 'by hand',
  });
const TWO = live<readonly Trade[]>([ended('newer', 9), ended('older', 8)]);
const NO_TRADE = live<readonly Trade[]>([]);
const foundFor = (line: string, trades = TWO, spoken = false): string[] => {
  const activity = { id: 'activity', title: 'Activity', also: 'history trades orders', kind: 'room' as const, go: () => undefined };
  const box = new Command(takesAway(trades), {
    here: () => null,
    open: () => undefined,
    visit: () => undefined,
    owns: true,
    places: [activity],
  });
  box.open();
  if (spoken) box.say(line);
  else box.type(line);
  return box.read().rows.map((r) => r.id);
};
const TAKES = /^do:(?:trader:|end keys|freeze|break|close$|no promise|again)/;

// Catches: "last trade" with "Take this device's permission to trade back" ready for Enter, because "lost" is nearly "last".
it.each(['last trade', 'my last trade', 'Last Trade', 'letzter Trade', 'mein letzter Trade'])(
  '“%s” finds the newest closed trade, or Activity while there is none',
  (line) => {
    expect(foundFor(line)).toEqual(['trade:newer', 'place:activity']);
    expect(foundFor(line, NO_TRADE)).toEqual(['place:activity']);
    expect(foundFor(line, { read: () => ({ is: 'loading' }), watch: () => () => undefined })).toEqual(['place:activity']);
    expect(foundFor(line, TWO, true)[0]).toBe('trade:newer');
  },
);
// Catches: "last trade" opening an older trade, because the newest was open for longer than the week that `plug.trades` holds (#19920).
it('“last trade” is the one that closed last, however long it was open, and never an older one while the whole list is read', () => {
  const visit = vi.fn(),
    heard = new Set<() => void>();
  let all: Known<readonly Trade[]> = { is: 'loading' };
  const trades: Live<readonly Trade[]> = { read: () => all, watch: (tell) => (heard.add(tell), () => heard.delete(tell)) },
    plug = takesAway(TWO),
    box = new Command({ ...plug, money: { ...plug.money!, trades } }, { here: () => null, open: () => undefined, visit, owns: true }),
    ids = () => box.read().rows.map((r) => r.id);
  box.open();
  box.type('last trade');
  expect(ids()).not.toContain('trade:newer');
  all = { is: 'known', value: [ended('held long', 10), ended('newer', 9), ended('older', 8)], at: 0 };
  for (const tell of heard) tell();
  box.type('my trades');
  expect(ids().slice(0, 3)).toEqual(['trade:held long', 'trade:newer', 'trade:older']);
  box.type('last trade');
  expect(ids()[0]).toBe('trade:held long');
  box.key({ key: 'Enter' });
  expect(visit).toHaveBeenCalledWith({ room: 'deal', part: 'held long', market: ETH.id });
});
// Catches: "what's next" answered with "New trade", because without "what's" the rest is one letter away from it (#19919).
it.each(["what's next", 'whats next', 'what is next?', 'what’s next', "what's new", 'whats new'])(
  '“%s” is no search for “New trade”',
  (line) => {
    expect(foundFor(line)).toEqual([]);
    expect(foundFor('new trade')).toContain('step:trade');
  },
);
it('“last trade” opens that trade’s own page', () => {
  const visit = vi.fn(),
    box = new Command(takesAway(TWO), { here: () => null, open: () => undefined, visit });
  box.open();
  box.type('last trade');
  box.key({ key: 'Enter' });
  expect(visit).toHaveBeenCalledWith({ room: 'deal', part: 'newer', market: ETH.id });
});
it('“my trades” finds them, newest first', () => {
  expect(foundFor('my trades').slice(0, 3)).toEqual(['trade:newer', 'trade:older', 'place:activity']);
  expect(foundFor('my trades', NO_TRADE)[0]).toBe('place:activity');
});
// Catches: a common word that happens to stand in such a line putting it under Enter.
it.each([
  'last trade',
  'trade',
  'my trades',
  'trades',
  'trading',
  'stop',
  'back',
  'end',
  'my account',
  'close',
  'remove',
  'lost',
  'start',
  'free',
  'everything',
  'everything I have',
  'all',
  'now',
])('“%s” offers nothing that takes something away', (line) => {
  for (const trades of [TWO, NO_TRADE]) expect(foundFor(line, trades).filter((id) => TAKES.test(id))).toEqual([]);
});
it.each([
  ['permission', 'do:trader:app'],
  ['take permission back', 'do:trader:app'],
  ['take this device’s permission to trade back', 'do:trader:app'],
  ['take permision back', 'do:trader:app'],
  ['revoke', 'do:trader:app'],
  ['device', 'do:trader:app'],
  ['stop this device from trading', 'do:trader:app'],
  ['lost phone', 'do:trader:d1.1'],
  ['end api keys', 'do:end keys'],
  ['end all keys', 'do:end keys'],
  ['end keys', 'do:end keys'],
  ['keys', 'do:end keys'],
  ['stop bots', 'do:end keys'],
  ['bot', 'do:end keys'],
  ['freeze', 'do:freeze'],
  ['take a break', 'do:break'],
  ['stop trading', 'do:break'],
  ['close my account', 'do:close'],
  ['delete account', 'do:close'],
  ['promise', 'do:no promise'],
  ['start over', 'do:again'],
])('“%s” still finds the line that does it', (line, id) => {
  expect(foundFor(line)).toContain(id);
});
// Catches: "freeze everything", the name of the button itself, answered with "Everything you have" and Card (#21288).
it.each([
  'freeze everything',
  'freeze every',
  'freeze',
  'freeze my account',
  'Freeze everything!',
  'freeze everything now',
  'freeze all',
  'freeze now',
  'freez everything',
  'lock everything',
])('“%s” puts the freeze first', (line) => {
  expect(foundFor(line)[0]).toBe('do:freeze');
});
// Catches: a freeze confirmed on the desk without a word about the trade whose stop loss may end with it: only the account's own page names each of them.
it.each([
  ['freeze my account', 'do:freeze', 'freeze'],
  ['take a break', 'do:break', 'break'],
  ['unauthorized account access', 'do:broken', 'compromised'],
])('“%s” from a screen without the account’s form opens its page at that step', (line, id, part) => {
  const visit = vi.fn(),
    box = new Command(takesAway(TWO), { here: () => null, open: () => undefined, visit });
  box.open();
  box.type(line);
  expect(box.read().rows[0]?.id).toBe(id);
  box.key({ key: 'Enter' });
  expect(visit).toHaveBeenCalledWith({ room: 'account', part });
});
// Catches: "when did I buy ETH" refused as not understood, or read as an order, while "buy ETH" stops being one (#19850).
it('leaves a purchase that is asked for to its answer, and never makes an order of it', () => {
  const lines = { on: true, now: live(null) } as never,
    said = vi.fn((_line: string) => ({ draft: null, parts: [], problems: [], next: [] })),
    ids = (line: string) => {
      const box = new Command(basePlug({ lines, say: said }), { here: () => ETH.id, open: () => undefined });
      box.open();
      box.type(line);
      return box.read().rows.map((r) => r.id);
    };
  for (const line of [
    'when did I buy ETH',
    'at what price did I sell ethereum?',
    'wann habe ich ETH gekauft',
    'WHEN DID\tI buy ETH?',
    'Zu welchem Preis hab’ ICH ETH verkauft?',
  ])
    expect(ids(line), line).toEqual([]);
  expect(said.mock.calls.filter(([line]) => line)).toEqual([]);
  for (const line of ['when did I buy a house', 'when should I buy ETH', 'when did I buy ETH and sell it'])
    expect(ids(line), line).toEqual(['question']);
  said.mockClear();
  ids('buy ETH');
  expect(said.mock.calls.some(([line]) => /buy eth/i.test(line))).toBe(true);
});

// Catches: Search said "ETH target order" and "ETH stop order" beside open orders that say Take profit and Stop loss.
it('names an exit as the open orders do, and finds it by that name and by the trader’s own word', () => {
  const exit = (id: string, more: Partial<Order>): Order => ({
    id,
    market: ETH.id,
    side: 'sell',
    kind: 'stop',
    size: '2',
    filled: '0',
    price: null,
    trigger: '2850',
    closesOnly: true,
    at: 1,
    ...more,
  });
  const orders = [
    exit('a', { role: 'stop' }),
    exit('b', { kind: 'target', role: 'target', trigger: '3200' }),
    exit('c', { side: 'buy', role: 'entry', closesOnly: false, trigger: '3100' }),
    exit('d', { side: 'buy', kind: 'limit', role: 'entry', closesOnly: false, price: '2700', trigger: null }),
  ];
  const box = new Command(basePlug({ orders: live(orders) }), { here: () => ETH.id, open: () => undefined });
  const named = (typed: string): string[] => {
    box.open();
    box.type(typed);
    return box.read().rows.flatMap((r) => (r.thing.is === 'order' ? [r.title] : []));
  };
  expect(named('eth').sort()).toEqual(['ETH buy order', 'ETH buy stop entry', 'ETH stop loss', 'ETH take profit']);
  for (const typed of ['target', 'take profit', 'eth take profit']) expect(named(typed), typed).toContain('ETH take profit');
  for (const typed of ['stop', 'stop loss', 'eth stop loss']) expect(named(typed), typed).toContain('ETH stop loss');
});

it('finds an open order in Search by its venue or client order reference, with or without cancel verb, and shows waiting and ref in subtext', () => {
  const first: Order = {
    id: '0x9c4cad2bc72729c8c3bf0e1716bb3493',
    venueId: '172ed2f2-1-1',
    market: ETH.id,
    side: 'buy',
    kind: 'limit',
    size: '2',
    filled: '0',
    price: '2950',
    trigger: null,
    closesOnly: false,
    at: 1,
    role: 'entry',
  };
  const stop: Order = {
    id: '0x12d1e36c2b657b65ee01b524e03aa3be',
    venueId: '172ed2f2-1-2',
    market: ETH.id,
    side: 'sell',
    kind: 'stop',
    size: '2',
    filled: '0',
    price: null,
    trigger: '2850',
    closesOnly: true,
    at: 1,
    role: 'stop',
    waitsFor: first.id,
  };
  const second: Order = {
    id: '0x74bce15001dc7da59c020bd73e7e84f6',
    venueId: '172ed2f2-1-3',
    market: ETH.id,
    side: 'buy',
    kind: 'limit',
    size: '3',
    filled: '0',
    price: '2900',
    trigger: null,
    closesOnly: false,
    at: 2,
    role: 'entry',
  };
  const box = new Command(basePlug({ orders: live([first, stop, second]) }), { here: () => ETH.id, open: () => undefined });
  const find = (q: string) => {
    box.open();
    box.type(q);
    return box.read().rows.filter((r) => r.thing.is === 'order');
  };

  expect(find('172ed2f2-1-1').map((r) => [r.id, r.note])).toEqual([
    ['order:0x9c4cad2bc72729c8c3bf0e1716bb3493', '2 at 2,950.0 · 172ed2f2-1-1'],
  ]);
  expect(find('cancel 172ed2f2-1-2').map((r) => [r.id, r.note])).toEqual([
    ['order:0x12d1e36c2b657b65ee01b524e03aa3be', '2 at 2,850.0 · waiting · 172ed2f2-1-2'],
  ]);
  // Typing "cancel <order-ref>" should not show a refused trade-line row above the matched order.
  box.open();
  box.type('cancel 172ed2f2-1-2');
  expect(box.read().rows.map((r) => r.id)).toEqual(['order:0x12d1e36c2b657b65ee01b524e03aa3be']);
  expect(find('0x74bce15001dc7da59c020bd73e7e84f6').map((r) => r.id)).toEqual(['order:0x74bce15001dc7da59c020bd73e7e84f6']);
  expect(find('74bce150').map((r) => r.id)).toEqual(['order:0x74bce15001dc7da59c020bd73e7e84f6']);
  // Short strings under 4 characters must not spuriously match hex references.
  expect(find('74b')).toEqual([]);
});

// Catches: the first action in Search invites a frozen person to allow trading (#20103).
it('leaves trading permission out of suggestions and typed results only while frozen', () => {
  for (const is of ['open', 'frozen'] as const) {
    const p = takesAway(NO_TRADE);
    const next = { words: 'Allow trading', allows: true as const, start: async () => {} };
    const box = new Command(
      {
        ...p,
        who: live({ as: 'person', name: null, blocked: null, next }),
        person: { ...p.person!, standing: live(partial<Standing>({ is, limits: [] })) },
      },
      { here: () => null, open: () => undefined },
    );
    box.open();
    for (const text of ['', 'allow trading']) {
      box.type(text);
      expect(box.read().rows.some((r) => r.title === next.words)).toBe(is === 'open');
    }
    box.close();
  }
});

// Catches: "send 200 to 0x…" that only says "Available in your wallet now: 100 USDC." and can't be pressed, while savings have the rest (2 Jan 2027, #23632).
it('leads to the review of a payment whose rest lies somewhere else, and to none that nothing helps', () => {
  const to = '0x' + '1'.repeat(40);
  const stop = { field: 'amount', words: 'Available in your wallet now: 100 USDC.', weight: 'stops' } as const;
  const preview = vi.fn(() => partial<ReturnType<NonNullable<Plug['money']>['preview']>>({ problems: [stop] }));
  const money = vi.fn();
  let helps: string | null = 'Your savings have the rest.';
  const box = new Command(basePlug({ money: { ...basePlug().money!, preview } }), {
    here: () => ETH.id,
    open: () => undefined,
    money,
    before: () => helps,
  });
  box.open();
  box.type(`send 200 to ${to}`);
  expect(box.read().rows[0]).toMatchObject({ id: 'money', note: helps, off: null, acts: [{ id: 'review' }] });
  box.run(box.read().rows[0]!);
  expect(money).toHaveBeenCalledExactlyOnceWith({ do: 'send', asset: 'USDC', amount: '200', from: 'wallet', to });
  helps = null;
  box.open();
  box.type(`send 201 to ${to}`);
  expect(box.read().rows[0]).toMatchObject({ id: 'money', off: stop.words, acts: [] });
});

// Catches: "send 300 to 0x…" stopping at "Your wallet holds no USDC that can be sent." for a new person with $10,000 in trading, which the form sends from there (beta, 2 Jan 2027).
it('sends from the place that can pay where the sentence names none, and from the named one where it does', () => {
  const to = '0x' + '1'.repeat(40);
  const preview = vi.fn(() => partial<ReturnType<NonNullable<Plug['money']>['preview']>>({ problems: [] }));
  const money = vi.fn();
  const box = new Command(basePlug({ money: { ...basePlug().money!, preview } }), {
    here: () => ETH.id,
    open: () => undefined,
    money,
    pays: () => 'trading',
  });
  for (const [line, from] of [
    [`send 300 to ${to}`, 'trading'],
    [`send 300 from my wallet to ${to}`, 'wallet'],
  ] as const) {
    box.open();
    box.type(line);
    expect(box.read().rows[0]!.title).toContain(from === 'trading' ? 'from trading' : 'from your wallet');
    box.run(box.read().rows[0]!);
    expect(money).toHaveBeenLastCalledWith({ do: 'send', asset: 'USDC', amount: '300', from, to });
  }
});

// Catches: a leftover recipient becoming a withdrawal to the owner's wallet, or a blocked payment turning into a trade.
it('requires a complete route and keeps a refused payment on that route', () => {
  const address = '0x' + '1'.repeat(40);
  const preview = vi.fn(() => partial<ReturnType<NonNullable<Plug['money']>['preview']>>({ problems: [] }));
  const box = new Command(
    basePlug({
      money: { ...basePlug().money!, preview },
      say: () => ({ draft: { do: 'withdraw', asset: 'USDC', amount: '100', to: address }, parts: [], problems: [], next: [] }),
    }),
    { here: () => ETH.id, open: () => undefined },
  );
  const choose = (words: string) => {
    box.type(words);
    return box.read().rows[0];
  };
  box.open();
  for (const words of [
    `withdraw 100 ${address}`,
    'withdraw 100 to',
    'withdraw 100 0x123',
    `withdraw 100 to my wallet ${address}`,
    `withdraw 100 from trading to ${address} to my wallet`,
  ]) {
    expect(choose(words), words).toMatchObject({ id: 'money', off: expect.stringContaining('recipient'), acts: [] });
  }
  // Whoever stopped at "to" hears what is missing, not to use the word they just typed (#20378).
  for (const words of ['withdraw 100 to', 'withdraw 100 from trading to', 'send 100 to'])
    expect(choose(words), words).toMatchObject({ title: expect.stringContaining('100'), off: 'Add the recipient after “to”.', acts: [] });
  expect(choose('withdraw 100 bogus place to')).toMatchObject({ off: expect.stringContaining('Check the source'), acts: [] });
  expect(preview).not.toHaveBeenCalled();
  for (const words of ['withdraw 100', 'withdraw 100usdc', 'withdraw 100 to my wallet.', 'withdraw 100 to my wallet, please!']) {
    expect(choose(words), words).toMatchObject({ id: 'money', off: null });
    expect(preview).toHaveBeenLastCalledWith({ do: 'move', asset: 'USDC', amount: '100', from: 'trading', to: 'wallet' });
  }
  // One dollar or a thousand, also where more words stand around it (#20693). Of a coin it is asked where they have a thousand times that much too.
  preview.mockClear();
  for (const words of [
    'withdraw 1.000 to',
    'move 1.000 from wallet to trading',
    'withdraw 1.000',
    'ask ana for 1.000',
    'split 1.000 with ana',
  ])
    expect(choose(words), words).toMatchObject({ title: 'Check the number', off: 'Type 1 or 1000.' });
  expect(preview).not.toHaveBeenCalled();
  expect(choose('withdraw 1.000 eth')).toMatchObject({ off: 'Type 1 or 1000.' });
  choose('withdraw 1.00 eth');
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ asset: 'ETH', amount: '1' }));
  expect(choose('move 50usdc to trading.')).toMatchObject({ id: 'money', off: null });
  expect(preview).toHaveBeenLastCalledWith({ do: 'move', asset: 'USDC', amount: '50', from: 'wallet', to: 'trading' });
  expect(choose(`withdraw 100 usdc from trading to ${address}`)).toMatchObject({
    id: 'money',
    off: null,
    note: expect.stringContaining('from trading'),
  });
  expect(preview).toHaveBeenLastCalledWith({ do: 'send', asset: 'USDC', amount: '100', from: 'trading', to: address });
  preview.mockReturnValue({
    ...preview(),
    arrives: '99',
    fee: '1',
    takes: 10,
    problems: [{ weight: 'stops', field: 'amount', words: 'Not enough in this wallet' }],
  });
  expect(choose('move 100 from wallet to trading')).toMatchObject({
    id: 'money',
    title: expect.stringContaining('from your wallet to trading'),
    note: '',
    off: 'Not enough in this wallet',
    acts: [],
  });
  expect(choose(`withdraw 100 to ${address}`)).toMatchObject({
    id: 'money',
    title: expect.stringContaining('from your wallet to 0x1111…1111'),
    note: '',
    off: 'Not enough in this wallet',
    acts: [],
  });
  expect(preview).toHaveBeenLastCalledWith({ do: 'send', asset: 'USDC', amount: '100', from: 'wallet', to: address });
});

// Catches: the percentage used an old mark without saying so when a position was open.
it('keeps the age of the price beside a scenario with a current position', () => {
  const old = partial<Quote>({ mark: '1500' });
  const row = answer('eth at 1600', {
    quote: () => ({ ...live(old), read: () => ({ is: 'old', value: old, at: Date.now() - 120000 }) }),
    whatIf: () => ({
      equity: null,
      change: '100',
      openProfit: '100',
      free: null,
      positions: [{ market: ETH.id, profit: '100', ends: null }],
    }),
  });
  expect(row?.note).toMatch(/price .+ old/);
});

// Catches: "can I sleep" answering only for the account here, so that nobody finds the page that answers it for any other.
it('offers the page for any address under the answer to "can I sleep", and only there', () => {
  const opened = vi.fn();
  vi.stubGlobal('window', { open: opened });
  const says = (on: boolean, text: string) => {
    const lines = partial<NonNullable<Plug['lines']>>({ on, now: live(null) });
    const box = new Command(basePlug({ positions: live([ethPos]), lines }), { here: () => ETH.id, open: () => undefined });
    box.open(text);
    const { rows } = box.read();
    if (rows.at(-1)?.id === 'step:sleep') box.run(rows.at(-1)!);
    return rows.map(({ id }) => id);
  };
  expect(says(true, 'can i sleep')).toEqual(['question', 'step:sleep']);
  expect(says(false, 'Can I sleep tonight?')).toEqual(['step:sleep']);
  expect(says(true, 'am i safe')).toEqual(['question']);
  expect(opened.mock.calls).toEqual([1, 2].map(() => ['/walk-away', '_blank', 'noopener,noreferrer']));
});
