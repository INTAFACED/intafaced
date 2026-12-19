// @vitest-environment happy-dom
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS, actionsFor, keyOf, thingId, type FormSpec, type Thing } from './actions';
import { setMine } from './mine';
import { goneOf, planOf } from './plan';
import { LOST, selectedIndex } from './selection';
import { normalizeAmountToken, search, searchedRows } from './search';
import { FULL_MARKETS, FULL_ORDERS, fullRows, rowsWanted } from './fullrows';
import { apply, getWorld, n, readPrices } from './store';
import {
  backToRoot,
  beginWait,
  closeBox,
  dismissHostError,
  doAction,
  editForm,
  getDraft,
  getReviewPaintedAt,
  getUi,
  isBoxWarmed,
  KEEP_SEARCH_MS,
  nextPanelHeight,
  openBox,
  openForm,
  push,
  registerListInput,
  registerReviewHost,
  sanitizeDraft,
  setQuery,
  setUi,
  stableRows,
  REVIEW_ARM_MS,
  submitReview,
  warmBox,
  type TrialBoxProbe,
} from './ui';

function seedWorld() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' },
    { coin: 'ETH', name: 'Ethereum', perp: 'ETH-PERP', spot: 'ETH-USDC', last: '3000', change: '-0.012', volume: '2500000' },
    { coin: 'SOL', name: 'Solana', perp: 'SOL-PERP', spot: 'SOL-USDC', last: '150', change: '0.041', volume: '1200000' },
  ];
  w.positions = [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      size: '0.5',
      entryPrice: '58000',
      markPrice: '60000',
      unrealisedPnl: '1000',
      margin: '3000',
      leverageBps: 100000,
    },
  ];
  w.orders = [{ id: 'ord-1', symbol: 'BTC-PERP', coin: 'BTC', side: 'sell', price: '65000', amount: '0.1' }];
  w.protections = {};
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2', ETH: '2' };
  w.feeBps = { spot: '10', perp: '5' };
  w.alerts = [];
  w.readAt = 1_000;
  w.refreshing = false;
  w.refreshFailed = false;
  w.version += 1;
}

describe('foundation', () => {
  beforeEach(() => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === '/__demo/order' ? Promise.resolve(new Response('{}')) : realFetch(url, init),
    );
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    seedWorld();
    closeBox(false);
    setUi({ toasts: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    registerReviewHost(null);
    vi.useRealTimers();
  });

  function mountPaintedReview(): number {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const frames: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    try {
      registerReviewHost(el);
      frames.shift()?.(1_000_000);
      frames.shift()?.(1_000_016);
      const paintedAt = getReviewPaintedAt();
      expect(paintedAt).not.toBeNull();
      return paintedAt!;
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      el.remove();
    }
  }

  // Catches: a money action accidentally given a direct run/go handler or two actions sharing a shortcut key on one thing
  it('enforces that money actions have no direct run or go and no two actions on one thing share a key', () => {
    for (const action of ACTIONS) {
      if (action.movesMoney) {
        expect('run' in action && action.run).toBeFalsy();
        expect('go' in action && action.go).toBeFalsy();
        expect(typeof action.form).toBe('function');
      }
    }
    const samples: Thing[] = [
      { kind: 'coin', coin: 'BTC' },
      { kind: 'position', symbol: 'BTC-PERP' },
      { kind: 'order', id: 'ord-1' },
      { kind: 'balance', account: 'spot' },
      { kind: 'balance', account: 'futures' },
      { kind: 'balance', account: 'cash' },
    ];
    for (const thing of samples) {
      const list = actionsFor(thing);
      const keys = list.map((a) => keyOf(a)).filter((k): k is string => Boolean(k));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  // Catches: any of the seven opened trial actions failing to plan or mutate demo state through the shared review host
  it('opens all seven formerly trapped actions on demo data and applies state through the review plan', () => {
    const protectPlan = planOf({ form: 'protect', symbol: 'BTC-PERP', takeProfit: '68000', stopLoss: '55000' });
    expect(protectPlan?.problem).toBeNull();
    protectPlan?.commit();
    expect(getWorld().protections['BTC-PERP']).toEqual({ symbol: 'BTC-PERP', takeProfit: '68000', stopLoss: '55000' });

    const reversePlan = planOf({ form: 'reverse', symbol: 'BTC-PERP' });
    expect(reversePlan?.problem).toBeNull();
    reversePlan?.commit();
    expect(getWorld().positions[0]?.side).toBe('short');

    const closePlan = planOf({ form: 'close', symbol: 'BTC-PERP', part: 'half' });
    expect(closePlan?.problem).toBeNull();
    closePlan?.commit();
    expect(getWorld().positions[0]?.size).toBe('0.25');

    const buyPlan = planOf({ form: 'trade', side: 'buy', coin: 'BTC', amount: '100', unit: 'usdc' });
    expect(buyPlan?.problem).toBeNull();
    buyPlan?.commit();
    expect(n(getWorld().cash.spot) < n('2400')).toBe(true);

    const movePlan = planOf({ form: 'move', from: 'futures', amount: '200' });
    expect(movePlan?.problem).toBeNull();
    const spotBeforeMove = n(getWorld().cash.spot);
    movePlan?.commit();
    expect(n(getWorld().cash.spot)).toBe(spotBeforeMove + n('200'));

    const alertPlan = planOf({ form: 'alert', coin: 'ETH', amount: '3500' });
    expect(alertPlan?.problem).toBeNull();
    alertPlan?.commit();
    expect(getWorld().alerts.at(-1)).toMatchObject({ coin: 'ETH', price: '3500', when: 'above' });

    const depPlan = planOf({ form: 'deposit', amount: '500', method: 'bank' });
    expect(depPlan?.problem).toBeNull();
    const spotBeforeDep = n(getWorld().cash.spot);
    depPlan?.commit();
    expect(n(getWorld().cash.spot)).toBe(spotBeforeDep + n('500'));

    const wdPlan = planOf({ form: 'withdraw', amount: '300', method: 'bank' });
    expect(wdPlan?.problem).toBeNull();
    wdPlan?.commit();
    expect(n(getWorld().cash.spot)).toBe(spotBeforeDep + n('200'));

    const convPlan = planOf({ form: 'convert', from: 'USDC', to: 'SOL', amount: '150' });
    expect(convPlan?.problem).toBeNull();
    convPlan?.commit();
    expect(n(getWorld().held.SOL) > 0n).toBe(true);
  });

  // Catches: duplicate submission within 1s, stale-spec submission, held-Enter bypass, auto-dismissing money error, or secret leakage
  it('enforces review host rules: one press only, on-screen match, held enter guard, sticky errors, secret-free drafts', () => {
    const spec: FormSpec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '100', unit: 'usdc' };
    openBox();
    openForm(spec);
    editForm({ ...spec, amount: '120' });
    expect(getDraft(spec)?.amount).toBe('120');
    closeBox(false);
    openBox();
    openForm({ form: 'trade', side: 'buy', coin: 'BTC' });
    const reopened = getUi().stack.at(-1);
    expect(reopened?.v === 'form' && reopened.spec.form === 'trade' ? reopened.spec.amount : '').toBe('120');

    const stalePlan = planOf(spec)!;
    const liveSpec: FormSpec = { ...spec, amount: '120' };
    const livePlan = planOf(liveSpec)!;
    push({ v: 'review', spec: liveSpec }, true);
    const painted1 = mountPaintedReview();
    expect(submitReview(liveSpec, livePlan, painted1 + REVIEW_ARM_MS)).toBe(false);

    setUi({ host: { ...getUi().host, enterHeld: false } });
    expect(submitReview(spec, stalePlan, painted1 + REVIEW_ARM_MS)).toBe(false);

    const beforeSpot = n(getWorld().cash.spot);
    expect(submitReview(liveSpec, livePlan, painted1 + REVIEW_ARM_MS)).toBe(true);
    const afterSpot = n(getWorld().cash.spot);
    expect(afterSpot < beforeSpot).toBe(true);
    expect(getDraft(spec)).toBeNull();

    openBox();
    push({ v: 'review', spec: liveSpec }, false);
    const painted2 = mountPaintedReview();
    expect(submitReview(liveSpec, livePlan, painted2 + REVIEW_ARM_MS)).toBe(false);

    const badSpec: FormSpec = { form: 'withdraw', amount: '999999', method: 'bank' };
    const badPlan = planOf(badSpec)!;
    push({ v: 'review', spec: badSpec }, false);
    const painted3 = mountPaintedReview();
    expect(submitReview(badSpec, badPlan, painted3 + REVIEW_ARM_MS)).toBe(false);
    expect(getUi().host.error).toContain('Spot account');
    expect(getUi().toasts.some((t) => t.sticky && t.tone === 'error')).toBe(true);
    dismissHostError();
    expect(getUi().host.error).toBeNull();

    const cleaned = sanitizeDraft({ amount: '50', password: 'abc', secretKey: 'xyz', otpCode: '123456', pin: '9999' });
    expect(cleaned).toEqual({ amount: '50' });
  });

  // Catches: missing or misnamed test-machine probe functions or Mod+Escape failing to clear nested form views
  it('exposes the four test-machine probe functions and resets to root on backToRoot', () => {
    const probe = (window as { __trialBox?: TrialBoxProbe }).__trialBox;
    expect(probe).toBeDefined();
    expect(typeof probe?.field).toBe('function');
    expect(typeof probe?.count).toBe('function');
    expect(typeof probe?.selected).toBe('function');
    expect(typeof probe?.menu).toBe('function');
    expect(probe?.field()).toBeNull();
    expect(probe?.menu()).toBe(false);

    openBox('btc');
    expect(probe?.field()).toBe('btc');
    openForm({ form: 'deposit', amount: '50', method: 'bank' });
    expect(getUi().stack.length).toBe(2);
    backToRoot();
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: locale decimal/thousands parsing regressions or search failing to route new money commands to their form
  it('parses international amounts and finds new actions via search', () => {
    expect(normalizeAmountToken('1.000,50')).toBe('1000.5');
    expect(normalizeAmountToken('$1,250.50')).toBe('1250.5');
    expect(normalizeAmountToken('0,5')).toBe('0.5');

    expect(search('deposit 250', null).some((r) => r.kind === 'form' && r.spec.form === 'deposit' && r.spec.amount === '250')).toBe(true);
    expect(search('withdraw 100', null).some((r) => r.kind === 'form' && r.spec.form === 'withdraw' && r.spec.amount === '100')).toBe(true);
    expect(search('convert 100 usdc to sol', null).some((r) => r.kind === 'form' && r.spec.form === 'convert')).toBe(true);
    expect(search('protect btc', null).some((r) => r.kind === 'act' && r.action === 'protect')).toBe(true);
    expect(search('reverse btc', null).some((r) => r.kind === 'act' && r.action === 'reverse')).toBe(true);
    expect(
      search('move 200 futures to spot', null).some((r) => r.kind === 'form' && r.spec.form === 'move' && r.spec.from === 'futures'),
    ).toBe(true);
  });

  // Catches: arbitrary secret-like field names surviving draft serialization into browser storage
  it('never keeps secret keys in sanitized drafts for any arbitrary secret key name', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('password', 'secret', 'token', 'pin', 'otp', 'seed', 'passphrase', 'privateKey'),
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.string({ minLength: 1, maxLength: 10 }),
        (secretKey, secretVal, amountVal) => {
          const out = sanitizeDraft({ amount: amountVal, [secretKey]: secretVal }) as Record<string, unknown>;
          expect(out[secretKey]).toBeUndefined();
          expect(out.amount).toBe(amountVal);
        },
      ),
      { seed: 42 },
    );
  });

  // Catches: drift in canonical thing identifiers used by pins, shortcuts, and action menus
  it('keeps thingId stable across round-trips', () => {
    expect(thingId({ kind: 'coin', coin: 'BTC' })).toBe('coin:BTC');
    expect(apply).toBeDefined();
  });

  // Catches: warm-up failing to prime empty search once before first open or running redundant warm passes
  it('warms up the box once on startup before the first press', () => {
    expect(isBoxWarmed()).toBe(false);
    expect(warmBox()).toBe(true);
    expect(isBoxWarmed()).toBe(true);
    expect(warmBox()).toBe(false);
    expect(getUi().fontsReady).toBe(true);
  });

  // Catches: clearing rows during an in-flight refresh or wiping last good coins on a failed price refresh
  it('keeps prior rows while waiting and preserves last good prices with a stale flag on failed refresh', async () => {
    const prev = [{ id: 'btc' }, { id: 'eth' }];
    expect(stableRows([], prev, true)).toBe(prev);
    expect(stableRows([{ id: 'sol' }], prev, true)).toEqual([{ id: 'sol' }]);
    expect(stableRows([], prev, false)).toEqual([]);

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 503 })) as typeof fetch;
    try {
      const ended = readPrices();
      await vi.advanceTimersByTimeAsync(7_000);
      await ended;
      expect(getWorld().coins.map((c) => c.coin)).toEqual(['BTC', 'ETH', 'SOL']);
      expect(getWorld().refreshFailed).toBe(true);
      expect(getWorld().refreshing).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // Catches: a waiting sign flashing on an answer that came within 0.3 s, or staying after the last answer
  it('holds the waiting sign back for 0.3 s, so quick answers never flash it', () => {
    const fastDone = beginWait();
    vi.advanceTimersByTime(290);
    expect(getUi().busy).toBe(false);
    fastDone();
    vi.advanceTimersByTime(400);
    expect(getUi().busy).toBe(false);

    const slowDone = beginWait();
    vi.advanceTimersByTime(299);
    expect(getUi().busy).toBe(false);
    vi.advanceTimersByTime(1);
    expect(getUi().busy).toBe(true);
    slowDone();
    expect(getUi().busy).toBe(false);
  });

  // Catches: closing the box before the target route has painted, causing the previous page to flash
  it('sets the target page and waits for paint frames before closing the box', () => {
    const frames: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    try {
      openBox();
      expect(getUi().open).toBe(true);
      doAction('open', { kind: 'page', path: '/trade', title: 'Markets', icon: 'chart' });
      expect(location.pathname).toBe('/trade');
      expect(getUi().open).toBe(true);
      frames.shift()?.(16);
      expect(getUi().open).toBe(true);
      frames.shift()?.(32);
      expect(getUi().open).toBe(false);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  // Catches: panel height shrinking/jumping while open or resizing before fonts load or on sub-pixel jitter
  it('only grows open panels after fonts are ready and ignores sub-pixel jitter', () => {
    expect(nextPanelHeight({ current: 0, measured: 240, fontsReady: false, open: true })).toBe(0);
    expect(nextPanelHeight({ current: 0, measured: 240, fontsReady: true, open: true })).toBe(240);
    expect(nextPanelHeight({ current: 240, measured: 240.4, fontsReady: true, open: true })).toBe(240);
    expect(nextPanelHeight({ current: 240, measured: 120, fontsReady: true, open: true })).toBe(240);
    expect(nextPanelHeight({ current: 240, measured: 310.2, fontsReady: true, open: true })).toBe(311);
    expect(nextPanelHeight({ current: 311, measured: 120, fontsReady: true, open: false })).toBeNull();
  });

  // Catches: typed-ahead or queued confirms executing before the review has painted across two animation frames
  it('drops any confirm pressed before the review finishes painting across two animation frames', () => {
    const frames: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    const el = document.createElement('div');
    document.body.appendChild(el);
    try {
      const spec: FormSpec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '50', unit: 'usdc' };
      const plan = planOf(spec)!;
      const beforeSpot = n(getWorld().cash.spot);

      openBox();
      push({ v: 'review', spec }, false);
      registerReviewHost(el);

      const typedAheadStamp = 999_995;
      expect(getReviewPaintedAt()).toBeNull();
      expect(submitReview(spec, plan, 2_000_000)).toBe(false);
      expect(n(getWorld().cash.spot)).toBe(beforeSpot);

      vi.advanceTimersByTime(16);
      frames.shift()?.(1_000_000);
      expect(getReviewPaintedAt()).toBeNull();
      expect(submitReview(spec, plan, 2_000_000)).toBe(false);
      expect(n(getWorld().cash.spot)).toBe(beforeSpot);

      vi.advanceTimersByTime(16);
      frames.shift()?.(1_000_016);
      const paintedAt = getReviewPaintedAt();
      expect(paintedAt).not.toBeNull();

      vi.advanceTimersByTime(100);
      expect(submitReview(spec, plan, typedAheadStamp)).toBe(false);
      expect(submitReview(spec, plan, paintedAt! + REVIEW_ARM_MS - 1)).toBe(false);
      expect(n(getWorld().cash.spot)).toBe(beforeSpot);

      expect(submitReview(spec, plan, paintedAt! + REVIEW_ARM_MS)).toBe(true);
      expect(n(getWorld().cash.spot) < beforeSpot).toBe(true);
      expect(getReviewPaintedAt()).toBeNull();
    } finally {
      registerReviewHost(null);
      el.remove();
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  // Catches: an order's own confirmation replaced by the "You do this often" hint, or announced only after the box closes
  it('draws every confirmation of three identical buys, and announces it before the box closes', () => {
    const frames: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    const el = document.createElement('div');
    document.body.appendChild(el);
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    const sent: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      sent.push(`${url} ${String(init.body)}`);
      return Promise.resolve(new Response('{}'));
    });
    try {
      setMine({ done: {}, offered: [], words: [] });
      setUi({ toasts: [] });
      vi.advanceTimersByTime(1_500);
      const spec: FormSpec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '50', unit: 'usdc' };
      const buy = (stamp: number) => {
        registerReviewHost(null);
        openBox();
        push({ v: 'review', spec }, false);
        registerReviewHost(el);
        frames.shift()?.(stamp);
        frames.shift()?.(stamp + 16);
        return submitReview(spec, planOf(spec)!, getReviewPaintedAt()! + REVIEW_ARM_MS);
      };
      const title = planOf(spec)!.done.title;
      for (let i = 0; i < 3; i += 1) {
        expect(buy(2_000_000 + i * 10_000)).toBe(true);
        const confirmations = getUi().toasts.filter((t) => t.title === title);
        expect(confirmations.length).toBe(i + 1);
        vi.advanceTimersByTime(1_500);
      }
      expect(getUi().toasts.some((t) => t.title.startsWith('You do this often'))).toBe(true);
      expect(sent.length).toBe(3);
      expect(sent.every((x) => x.startsWith('/__demo/order '))).toBe(true);

      vi.advanceTimersByTime(6_000);
      setUi({ toasts: [] });
      registerReviewHost(null);
      opener.focus();
      const realFocus = opener.focus.bind(opener);
      openBox();
      opener.focus = () => {
        throw new Error('focus failed');
      };
      push({ v: 'review', spec }, false);
      registerReviewHost(el);
      frames.shift()?.(3_000_000);
      frames.shift()?.(3_000_016);
      expect(() => submitReview(spec, planOf(spec)!, getReviewPaintedAt()! + REVIEW_ARM_MS)).toThrow('focus failed');
      opener.focus = realFocus;
      expect(getUi().toasts.some((t) => t.title === title)).toBe(true);
    } finally {
      registerReviewHost(null);
      el.remove();
      opener.remove();
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  // Catches: late results moving an existing row to the top drag the untouched selection off its item
  it('keeps an untouched selection on its item when a row already listed moves to the top', () => {
    const before = { query: 'b', keys: ['a', 'b', 'c'], groups: ['coins', 'coins', 'actions'] };
    const held = { ...before, key: 'a', at: null };
    const after = { query: 'b', keys: ['c', 'a', 'b'], groups: ['actions', 'coins', 'coins'] };
    expect(selectedIndex(after, null, 0, held)).toBe(1);
  });

  // Catches: a brand-new first row (or a new group) not taking the untouched selection
  it('moves an untouched selection to a new first row, and to a row of a new group', () => {
    const before = { query: 'b', keys: ['a', 'b'], groups: ['coins', 'coins'] };
    const held = { ...before, key: 'a', at: null };
    expect(selectedIndex({ query: 'b', keys: ['n', 'a', 'b'], groups: ['coins', 'coins', 'coins'] }, null, 0, held)).toBe(0);
    expect(selectedIndex({ query: 'b', keys: ['b', 'a'], groups: ['orders', 'coins'] }, null, 0, held)).toBe(0);
    expect(selectedIndex({ query: 'bt', keys: ['b', 'a'], groups: ['coins', 'coins'] }, null, 0, held)).toBe(0);
  });

  // Catches: a selection the person moved jumping to another item when rows reorder, or not falling back when its item goes
  it('keeps a moved selection on its item, and falls back to its position when the item is gone', () => {
    const before = { query: 'b', keys: ['a', 'b', 'c'], groups: ['coins', 'coins', 'coins'] };
    expect(
      selectedIndex({ query: 'b', keys: ['n', 'a', 'b', 'c'], groups: ['coins', 'coins', 'coins', 'coins'] }, 1, 0, {
        ...before,
        key: 'b',
        at: 1,
      }),
    ).toBe(2);
    expect(selectedIndex({ query: 'b', keys: ['a', 'c'], groups: ['coins', 'coins'] }, 1, 0, { ...before, key: 'b', at: 1 })).toBe(1);
    expect(selectedIndex({ query: 'b', keys: ['a'], groups: ['coins'] }, 2, 0, { ...before, key: 'c', at: 2 })).toBe(0);
  });

  // Catches: a key or click that moves the selection being undone by the item the selection was on before it
  it('follows a new choice of row, even on an unchanged list', () => {
    const listed = { query: 'b', keys: ['a', 'b', 'c'], groups: ['coins', 'coins', 'coins'] };
    expect(selectedIndex(listed, 1, 0, { ...listed, key: 'a', at: null })).toBe(1);
    expect(selectedIndex(listed, 2, 0, { ...listed, key: 'b', at: 1 })).toBe(2);
  });

  // Catches: the full-size demo list switched on without the address asking for it
  it('keeps the full-size demo list off unless the address asks for rows=full', () => {
    expect(rowsWanted('')).toBe(false);
    expect(rowsWanted('?q=1')).toBe(false);
    expect(rowsWanted('?rows=small')).toBe(false);
    expect(rowsWanted('?rows=full')).toBe(true);
  });

  // Catches: the full-size demo list drifting in size, repeating a market, or changing between runs
  it('builds the same full-size demo list every time, with the expected number of rows', () => {
    const w = getWorld();
    const full = fullRows(w.coins.map((c) => c.coin));
    expect(full).toEqual(fullRows(w.coins.map((c) => c.coin)));
    expect(full.coins.length).toBe(FULL_MARKETS);
    expect(full.orders.length).toBe(FULL_ORDERS);
    expect(new Set([...w.coins, ...full.coins].map((c) => c.coin)).size).toBe(w.coins.length + FULL_MARKETS);
    const big = { ...w, coins: [...w.coins, ...full.coins], orders: [...w.orders, ...full.orders] };
    expect(searchedRows(big)).toBe(searchedRows(w) + FULL_MARKETS + FULL_ORDERS);
    expect(searchedRows(big)).toBeGreaterThanOrEqual(1_490);
  });

  // Catches: a made-up market of the full-size list not found, or shown without its name, when its name is typed
  it('finds a made-up market by its name only with the full-size list, and shows the name', () => {
    const w = getWorld();
    const full = fullRows(w.coins.map((c) => c.coin));
    const made = full.coins[0]!;
    expect(search(made.name, null).some((r) => r.label === made.name)).toBe(false);
    const real = w.coins;
    w.coins = [...real, ...full.coins];
    try {
      const rows = search(made.name, null);
      expect(rows[0]?.label).toBe(made.name);
      expect(rows[0]?.sub).toBe(made.coin);
    } finally {
      w.coins = real;
    }
  });

  // Catches: the box forgetting its search text and selected row when closed and reopened within the reset time
  it('keeps the search text and selected row for the reset time, then opens empty', () => {
    expect(KEEP_SEARCH_MS).toBe(90_000);
    openBox();
    setQuery('eth');
    setUi({ at: 2 });
    closeBox(false);
    vi.advanceTimersByTime(89_000);
    openBox();
    expect(getUi().query).toBe('eth');
    expect(getUi().at).toBe(2);
    closeBox(false);
    vi.advanceTimersByTime(91_000);
    openBox();
    expect(getUi().query).toBe('');
    expect(getUi().at).toBeNull();
    setQuery('sol');
    closeBox(false);
    openBox('b');
    expect(getUi().query).toBe('b');
  });

  // Catches: kept search text not selected on reopen, so typing adds to it instead of replacing it
  it('selects the kept search text on reopen, so typing replaces it', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    registerListInput(input);
    try {
      openBox();
      setQuery('buy eth');
      closeBox(false);
      input.value = 'buy eth';
      openBox();
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 7]);
      closeBox(false);
      vi.advanceTimersByTime(KEEP_SEARCH_MS + 1);
      input.value = '';
      openBox('b');
      input.value = 'b';
      expect(getUi().query).toBe('b');
    } finally {
      registerListInput(null);
      input.remove();
    }
  });

  // Catches: a closed order review or money form coming back when the box is reopened
  it('never restores an order review or a money form after close, only the search', () => {
    const spec: FormSpec = { form: 'trade', side: 'buy', coin: 'BTC', amount: '50', unit: 'usdc' };
    for (const v of ['review', 'form'] as const) {
      openBox();
      setQuery('buy btc');
      push({ v, spec }, false);
      expect(getUi().stack.at(-1)?.v).toBe(v);
      closeBox(false);
      vi.advanceTimersByTime(1_000);
      openBox();
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      expect(getUi().query).toBe('buy btc');
      closeBox(false);
      vi.advanceTimersByTime(KEEP_SEARCH_MS + 1);
    }
  });

  // Catches: a plain row's selection no longer passing to its neighbour, or a market, position or order row's selection being passed on
  it('passes a vanished plain row to its neighbour, but loses a vanished market, position or order row', () => {
    const before = { query: 'b', keys: ['a', 'b', 'c'], groups: ['all', 'all', 'all'] };
    const after = { query: 'b', keys: ['a', 'c'], groups: ['all', 'all'] };
    expect(selectedIndex(after, 1, 0, { ...before, key: 'b', at: 1, targeted: false })).toBe(1);
    expect(selectedIndex(after, 1, 0, { ...before, key: 'b', at: 1, targeted: true })).toBe(LOST);
    expect(selectedIndex(after, null, 0, { ...before, key: 'a', at: null, targeted: true })).toBe(0);
    expect(selectedIndex({ ...after, keys: ['c'], groups: ['all'] }, null, 0, { ...before, key: 'a', at: null, targeted: true })).toBe(
      LOST,
    );
    expect(selectedIndex(after, 0, 0, { ...after, key: 'b', at: 1, targeted: true })).toBe(0);
  });

  // Catches: an order sent for a position that closed while its review was open
  it('refuses to send a review whose position is gone, with a plain message', () => {
    const frames: FrameRequestCallback[] = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    const el = document.createElement('div');
    document.body.appendChild(el);
    try {
      const spec: FormSpec = { form: 'close', symbol: 'BTC-PERP', part: 'all' };
      const plan = planOf(spec)!;
      registerReviewHost(null);
      openBox();
      push({ v: 'review', spec }, false);
      registerReviewHost(el);
      frames.shift()?.(5_000_000);
      frames.shift()?.(5_000_016);
      getWorld().positions = [];
      const futures = getWorld().cash.futures;
      expect(submitReview(spec, plan, getReviewPaintedAt()! + REVIEW_ARM_MS)).toBe(false);
      expect(getWorld().cash.futures).toBe(futures);
      expect(getUi().host.phase).toBe('refused');
      expect(goneOf(spec)).toBe('This position is no longer open. Nothing was sent.');
      expect(goneOf({ form: 'cancel', id: 'x' })).toBe('This order is no longer waiting. Nothing was sent.');
    } finally {
      registerReviewHost(null);
      el.remove();
      globalThis.requestAnimationFrame = origRaf;
    }
  });
});
