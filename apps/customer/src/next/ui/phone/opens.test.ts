import { expect, it } from 'vitest';
import type { Draft, Outcome } from '../../plug.ts';
import type { MoneyDraft, SaleAsk } from '../../plug/money.ts';
import { about, applyOpen, fills, keepUnder, resolveFrom, staysUnder, type Any, type StackSheet } from './opens.ts';
import { inSight, keyboardAt } from './keyboard.ts';

/** What the page lifts for the keyboard: `page` tall, `v` in sight, and drawn `drawn` times as large by itself. */
const lift = (page: number, v: { height: number; scale: number; offsetTop: number }, drawn: number): number =>
  keyboardAt(true, page, page, ...inSight(v, drawn)).lift;

// Catches: the field or its button under the keyboard for somebody with larger text, whose page is drawn above 1 by itself (the review of #17687),
// and a page that lifts for a keyboard that isn't there, because two fingers enlarged it.
it('measures the keyboard, and neither larger text nor two fingers', () => {
  expect(lift(844, { height: 508, scale: 1, offsetTop: 0 }, 1)).toBe(336);
  expect(lift(690, { height: 410, scale: 1.2, offsetTop: 0 }, 1.2)).toBe(280);
  expect(lift(690, { height: 410, scale: 1.2, offsetTop: 40 }, 1.2)).toBe(240);
  expect(lift(844, { height: 422, scale: 2, offsetTop: 200 }, 1)).toBe(0);
  expect(lift(690, { height: 345, scale: 2.4, offsetTop: 100 }, 1.2)).toBe(0);
  expect(lift(844, { height: 254, scale: 2, offsetTop: 100 }, 1)).toBe(336);
});

// Catches: "It didn’t go out. Review it again" standing under the receipt of the second try, which did go out: one press more sends the order twice.
it('takes the offer of a refused order away as soon as the next try begins', () => {
  const draft: Draft = { do: 'flip', market: 'ETH-PERP' },
    done = (out: Outcome): Any => ({ k: 'done', draft, out, words: 'TEST' }),
    refused = done({ result: 'refused', code: 'next.too_slow', words: 'TEST' }),
    went = done({ result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true }),
    coin: Any = { k: 'coin', id: 'ETH' },
    sure: Any = { k: 'sure', draft };
  expect(staysUnder([refused, sure], 1, went)).toBe(0);
  expect(staysUnder([coin, sure, refused, sure], 3, went)).toBe(1);
  // Catches: going back while the second try was on its way, and reading "It didn’t go out. Review it again" while the exchange was filling it (the beta).
  expect(staysUnder([refused], 0, sure)).toBe(0);
  expect(staysUnder([coin, refused], 1, sure)).toBe(1);
  // The same with the review put away: whatever would send this order again goes, and work on something else stays.
  expect(staysUnder([refused], 0, went)).toBe(0);
  const form: Any = { k: 'trade', id: 'ETH', market: 'ETH-PERP' } as Any,
    other: Any = { k: 'trade', id: 'SOL', market: 'SOL-PERP' } as Any;
  expect(staysUnder([coin, form], 1, went)).toBe(1);
  expect(staysUnder([coin, other], 1, went)).toBe(2);
  expect(staysUnder([coin], 0, went)).toBe(1);
  expect(staysUnder([coin, { k: 'swap', id: 'ETH', way: 'buy' }], 1, went)).toBe(1);
  // What went through stays: from its receipt somebody went on to another trade.
  expect(staysUnder([went, coin, sure], 2, went)).toBe(2);
});

// Catches: the upper half of a trade's form out of sight on an iPhone with iOS 26, which calls the window as short as what the keyboard leaves
// while the page stays as tall as it was (read from Mobile Safari 26.5: 695 tall, 358 in sight, moved up by 337).
it('measures the page and not the window, also when it was moved up for the keyboard', () => {
  const at = (offsetTop: number, top: number) => keyboardAt(true, 695, 695, ...inSight({ height: 358, scale: 1, offsetTop }, 1, top));
  expect(at(337, -337)).toEqual({ types: true, lift: 0, pan: 337, see: 358 });
  expect(at(120, -120)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
  expect(at(120, 0)).toEqual({ types: true, lift: 217, pan: 120, see: 358 });
});

// Catches: "sell all my uni at 6" opening nothing on the phone, and "sell $100 of my sol above 70" opening a form that would have sold 100 SOL.
it('opens the form of a coin only with an amount that form counts in', () => {
  const swap = (x: { amount?: string; at?: string }): boolean => fills({ k: 'swap', id: 'UNI', way: 'sell', ...x });
  expect(swap({ amount: '380.9', at: '6' })).toBe(true);
  expect(swap({ at: '6' })).toBe(true);
  expect(swap({ amount: '$100', at: '70' })).toBe(false);
  expect(swap({ amount: '2 sol' })).toBe(false);
  expect(swap({})).toBe(false);
});

// Catches: a refused or unanswered receipt for a market surviving beneath a later accepted receipt when separated by a coin sheet,
// so swiping down reveals "It didn’t go out" or "No answer yet" for an order that just went through.
it('prunes refused and unanswered receipts for the same market anywhere below a later receipt, even across coin sheets', () => {
  const ethDraft: Draft = { do: 'flip', market: 'ETH-PERP' },
    solDraft: Draft = { do: 'flip', market: 'SOL-PERP' },
    done = (draft: Draft, out: Outcome): Any => ({ k: 'done', draft, out, words: 'TEST' }),
    refusedOut: Outcome = { result: 'refused', code: 'next.too_slow', words: 'TEST' },
    unansweredOut: Outcome = { result: 'unanswered', words: 'No answer yet.' },
    acceptedOut: Outcome = { result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true },
    ethRefused = done(ethDraft, refusedOut),
    ethUnanswered = done(ethDraft, unansweredOut),
    ethAccepted = done(ethDraft, acceptedOut),
    solRefused = done(solDraft, refusedOut),
    ethCoin: Any = { k: 'coin', id: 'ETH' },
    ethTrade: Any = { k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long' },
    ethSure: Any = { k: 'sure', draft: ethDraft },
    kept = (pages: readonly Any[], from: number, page: Any, openerLive?: boolean): readonly Any[] =>
      keepUnder(
        pages.map((p) => ({ page: p })),
        from,
        page,
        openerLive,
      ).map((x) => x.page);

  expect(kept([ethCoin, ethRefused, ethCoin, ethTrade, ethSure], 4, ethAccepted)).toEqual([ethCoin, ethCoin]);
  expect(kept([ethCoin, ethUnanswered, ethCoin, ethSure], 3, ethAccepted)).toEqual([ethCoin, ethCoin]);
  expect(kept([ethCoin, ethUnanswered, ethSure], 2, ethAccepted)).toEqual([ethCoin]);
  // Refused receipt for another market stays untouched; an earlier accepted receipt stays too.
  expect(kept([ethCoin, solRefused, ethCoin, ethSure], 3, ethAccepted)).toEqual([ethCoin, solRefused, ethCoin]);
  expect(kept([ethAccepted, ethCoin, ethSure], 2, ethAccepted)).toEqual([ethAccepted, ethCoin]);
  // Even when the review sheet was dismissed before the answer came back.
  expect(kept([ethCoin, ethRefused, ethCoin], 2, ethAccepted, false)).toEqual([ethCoin, ethCoin]);
  // Close-all unanswered followed by CloseRest retry.
  const allUnanswered = done({ do: 'close all' }, unansweredOut),
    restDraft: Draft = { do: 'close all', only: ['ETH-PERP'] },
    restSure: Any = { k: 'sure', draft: restDraft },
    restAccepted = done(restDraft, acceptedOut);
  expect(kept([allUnanswered, restSure], 1, restAccepted)).toEqual([]);
});

// Catches: duplicate REVIEW sheets for the same market or domain stacking on top of each other,
// letting the user confirm one review and immediately land on a second stale review underneath.
it('allows at most one live REVIEW sheet per market or domain', () => {
  const ethCoin: Any = { k: 'coin', id: 'ETH' },
    solCoin: Any = { k: 'coin', id: 'SOL' },
    ethTrade: Any = { k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long' },
    sureHalf: Any = { k: 'sure', draft: { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' } },
    sureAll: Any = { k: 'sure', draft: { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } },
    solSure: Any = { k: 'sure', draft: { do: 'flip', market: 'SOL-PERP' } },
    moneyA: MoneyDraft = { do: 'move', asset: 'USDC', amount: '10', from: 'trading', to: 'wallet' },
    moneyB: MoneyDraft = { do: 'move', asset: 'USDC', amount: '20', from: 'trading', to: 'wallet' },
    saleA: SaleAsk = { asset: 'ETH', amount: '1' },
    saleB: SaleAsk = { asset: 'ETH', amount: '2' },
    kept = (pages: readonly Any[], from: number, page: Any): readonly Any[] =>
      keepUnder(
        pages.map((p) => ({ page: p })),
        from,
        page,
      ).map((x) => x.page);

  expect(kept([ethCoin, sureHalf], 1, sureAll)).toEqual([ethCoin]);
  expect(kept([ethCoin, sureHalf, ethCoin, ethTrade], 3, sureAll)).toEqual([ethCoin, ethCoin, ethTrade]);
  expect(kept([ethCoin, sureHalf, solCoin], 2, solSure)).toEqual([ethCoin, sureHalf, solCoin]);
  expect(
    kept([ethCoin, { k: 'suremoney', draft: moneyA }, { k: 'shift', from: 'trading', to: 'wallet' }], 2, { k: 'suremoney', draft: moneyB }),
  ).toEqual([ethCoin, { k: 'shift', from: 'trading', to: 'wallet' }]);
  expect(kept([ethCoin, { k: 'suresell', ask: saleA }, { k: 'sell', id: 'ETH' }], 2, { k: 'suresell', ask: saleB })).toEqual([
    ethCoin,
    { k: 'sell', id: 'ETH' },
  ]);

  // Identical top review is a no-op (never unmounts an in-flight review), while a different draft replaces the earlier review.
  let nextId = 1;
  const make = (page: Any): StackSheet => ({ id: nextId++, page, out: false, line: null });
  let stack: readonly StackSheet[] = applyOpen([], ethCoin, -1, undefined, make);
  stack = applyOpen(stack, sureHalf, 0, stack[0]!.id, make);
  const sameTop = applyOpen(stack, sureHalf, 1, stack[1]!.id, make);
  expect(sameTop).toBe(stack);
  // Catches: the same request from underneath remounting an in-flight review (#18360). Counting live pages misses a changed sheet id.
  const covered = applyOpen(stack, solCoin, 1, stack[1]!.id, make);
  const reopened = applyOpen(covered, sureHalf, 0, stack[0]!.id, make);
  expect(reopened.filter((x) => !x.out)).toEqual(stack);
  expect(reopened.find((x) => x.id === covered[2]!.id)?.out).toBe(true);
  const replaced = applyOpen(stack, sureAll, 1, stack[1]!.id, make);
  expect(replaced.filter((x) => !x.out).map((x) => x.page)).toEqual([ethCoin, sureAll]);
});

// Catches: about() returning "" for suresell, money sheets, markets, and market-less orders,
// causing a dismissed close-all receipt to pop unrelated money forms while a dismissed suresell failed to match its sold receipt.
it('separates domains in about() so money, sales, orders and close-all never collide', () => {
  const acceptedOut: Outcome = { result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true },
    closeAllDone: Any = { k: 'done', draft: { do: 'close all' }, out: acceptedOut, words: 'TEST' },
    sendForm: Any = { k: 'send', to: '0x1', name: 'Ada' },
    sureSell: Any = { k: 'suresell', ask: { asset: 'ETH', amount: '1' } },
    soldEth: Any = { k: 'sold', asset: 'ETH', amount: '1', price: '3000', gets: '2997', fee: '3', left: '0', dollars: '2997', at: 1 },
    ethCoin: Any = { k: 'coin', id: 'ETH' };

  expect(about(sureSell)).toBe('sale:ETH');
  expect(about(soldEth)).toBe('sale:ETH');
  expect(about(sendForm)).toBe('money');
  expect(about(closeAllDone)).toBe('order:all');
  expect(about({ k: 'markets', buy: true })).toBe('markets');

  // Dismissed close-all receipt must not pop an unrelated money form.
  expect(staysUnder([ethCoin, sendForm], 1, closeAllDone)).toBe(2);
  // Dismissed wallet sale review still pops its sell form when sold arrives.
  expect(staysUnder([ethCoin, { k: 'sell', id: 'ETH' }], 1, soldEth)).toBe(1);
  // Dismissed order-edit review pops its order sheet.
  expect(
    staysUnder([ethCoin, { k: 'order', id: 'ord-1' }], 1, {
      k: 'done',
      draft: { do: 'change order', orderId: 'ord-1', price: '2500' },
      out: acceptedOut,
      words: 'TEST',
    }),
  ).toBe(1);
});

// Catches: an async receipt callback capturing numeric stack index `at` and wiping a newer unrelated SOL flow
// after the original ETH review sheet was dismissed while in flight.
it('uses stable sheet identity so a late receipt from a dismissed review never overwrites a newer sheet at its old index', () => {
  let nextId = 1;
  const make = (page: Any): StackSheet => ({ id: nextId++, page, out: false, line: null }),
    livePages = (s: readonly StackSheet[]): readonly Any[] => s.filter((x) => !x.out).map((x) => x.page),
    ethCoin: Any = { k: 'coin', id: 'ETH' },
    ethDraft: Draft = { do: 'flip', market: 'ETH-PERP' },
    ethSure: Any = { k: 'sure', draft: ethDraft },
    ethDone: Any = {
      k: 'done',
      draft: ethDraft,
      out: { result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true },
      words: 'TEST',
    },
    solTrade: Any = { k: 'trade', id: 'SOL', market: 'SOL-PERP', side: 'long' },
    solSure: Any = { k: 'sure', draft: { do: 'flip', market: 'SOL-PERP' } };

  let stack: readonly StackSheet[] = applyOpen([], ethCoin, -1, undefined, make);
  const coinId = stack[0]!.id;
  stack = applyOpen(stack, ethSure, 0, coinId, make);
  const dismissedSureId = stack[1]!.id;
  // User swipes down ETH review while send() is in flight, then opens SOL trade + SOL review.
  stack = stack.map((x) => (x.id === dismissedSureId ? { ...x, out: true } : x));
  stack = applyOpen(stack, solTrade, 0, coinId, make);
  const solTradeId = stack.at(-1)!.id;
  stack = applyOpen(stack, solSure, 1, solTradeId, make);

  const live = stack.filter((x) => !x.out);
  expect(resolveFrom(live, 1, dismissedSureId)).toEqual({ from: 2, openerLive: false });
  stack = applyOpen(stack, ethDone, 1, dismissedSureId, make);
  expect(livePages(stack)).toEqual([ethCoin, solTrade, solSure, ethDone]);

  // Conversely, when the opener sheet is still live but shifted to index 0, fromId still locates it accurately.
  const shifted: readonly StackSheet[] = [{ id: 99, page: ethSure, out: false, line: null }];
  expect(resolveFrom(shifted, 1, 99)).toEqual({ from: 0, openerLive: true });
  expect(livePages(applyOpen(shifted, ethDone, 1, 99, make))).toEqual([ethDone]);

  // Catches: a deal sheet at index 0 dropping and remounting when columns/deal updates its own id via at = -1 (fromId = undefined).
  const bottomDeal: readonly StackSheet[] = [{ id: 7, page: { k: 'deal', market: 'ETH-PERP', id: null }, out: false, line: null }],
    updatedDeal: Any = { k: 'deal', market: 'ETH-PERP', id: 'deal-42' };
  expect(applyOpen(bottomDeal, updatedDeal, -1, undefined, make)).toEqual([{ id: 7, page: updatedDeal, out: false, line: null }]);
});

// Catches: multi-step phone sheet sequences violating the two stack invariants:
// (1) at most one live REVIEW sheet per market/domain, (2) no refused/unanswered receipt beneath a later accepted receipt for the same market.
it('preserves review-uniqueness and receipt-freshness invariants across complex sheet sequences', () => {
  let nextId = 1;
  const make = (page: Any): StackSheet => ({ id: nextId++, page, out: false, line: null }),
    ethDraft1: Draft = { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
    ethDraft2: Draft = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' },
    solDraft: Draft = { do: 'flip', market: 'SOL-PERP' },
    done = (draft: Draft, out: Outcome): Any => ({ k: 'done', draft, out, words: 'TEST' }),
    refusedOut: Outcome = { result: 'refused', code: 'next.too_slow', words: 'TEST' },
    unansweredOut: Outcome = { result: 'unanswered', words: 'No answer yet.' },
    acceptedOut: Outcome = { result: 'accepted', filled: '1', price: '60', orders: ['0x1'], protected: true },
    reviews = new Set<Any['k']>(['sure', 'suremoney', 'suresell']),
    steps: readonly Any[] = [
      { k: 'coin', id: 'ETH' },
      done(ethDraft1, refusedOut),
      { k: 'coin', id: 'ETH' },
      { k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long' },
      { k: 'sure', draft: ethDraft1 },
      { k: 'sure', draft: ethDraft2 },
      { k: 'coin', id: 'SOL' },
      { k: 'sure', draft: solDraft },
      done(ethDraft2, acceptedOut),
      done(ethDraft1, unansweredOut),
      { k: 'coin', id: 'ETH' },
      { k: 'sure', draft: ethDraft1 },
      done(ethDraft1, acceptedOut),
      { k: 'send', to: '0x1', name: 'Ada' },
      { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '10', from: 'trading', to: 'wallet' } },
      { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '20', from: 'trading', to: 'wallet' } },
      { k: 'move', id: 'm1' },
      { k: 'sell', id: 'ETH' },
      { k: 'suresell', ask: { asset: 'ETH', amount: '1' } },
      { k: 'suresell', ask: { asset: 'ETH', amount: '2' } },
      { k: 'sold', asset: 'ETH', amount: '2', price: '3000', gets: '5994', fee: '6', left: '0', dollars: '5994', at: 1 },
    ];

  let stack: readonly StackSheet[] = [];
  for (const page of steps) {
    const liveBefore = stack.filter((x) => !x.out),
      top = liveBefore.at(-1);
    stack = applyOpen(stack, page, liveBefore.length - 1, top?.id, make);
    const live = stack.filter((x) => !x.out).map((x) => x.page);
    // Invariant 1: at most one live REVIEW per domain/market.
    const seenReviews = new Set<string>();
    for (const p of live) {
      if (!reviews.has(p.k)) continue;
      const key = about(p);
      expect(seenReviews.has(key), `duplicate review ${key} after ${page.k}`).toBe(false);
      seenReviews.add(key);
    }
    // Invariant 2: no refused or unanswered receipt beneath a later accepted receipt for the same market/domain.
    for (let i = 0; i < live.length; i++) {
      const p = live[i]!;
      if (p.k !== 'done' || p.out.result !== 'accepted') continue;
      const key = about(p);
      const staleBelow = live.slice(0, i).filter((x) => x.k === 'done' && x.out.result !== 'accepted' && about(x) === key);
      expect(staleBelow, `stale receipt under accepted ${key}`).toEqual([]);
    }
  }
});

// Catches: a second real order out of the filled form that still stood under the page of the one that was just sent from the wallet.
it('takes the review and its form away under an order that was just sent from the wallet, and nothing under one that is only looked at', () => {
  const coin: Any = { k: 'coin', id: 'ETH' },
    form: Any = { k: 'swap', id: 'ETH', way: 'buy' },
    sell: Any = { k: 'sell', id: 'ETH' },
    other: Any = { k: 'swap', id: 'SOL', way: 'buy' },
    sure: Any = { k: 'surewallet', ask: { do: 'now', side: 'buy', coin: 'ETH', give: '50', opened: 1 } },
    sent: Any = { k: 'fromwallet', id: 'o1', sent: 'ETH' },
    looked: Any = { k: 'fromwallet', id: 'o0' },
    kept = (pages: readonly Any[], page: Any, openerLive = true): readonly Any[] =>
      keepUnder(
        pages.map((p) => ({ page: p })),
        pages.length - 1,
        page,
        openerLive,
      ).map((x) => x.page);
  expect(kept([coin, form, sure], sent)).toEqual([coin]);
  expect(kept([coin, sell, sure], sent)).toEqual([coin]);
  expect(kept([coin, other, sure], sent)).toEqual([coin, other]);
  // The review was put away before the answer came.
  expect(kept([coin, form], sent, false)).toEqual([coin]);
  // "Check it", from the review of the same order: it is still there to go back to.
  expect(kept([coin, form, sure], looked)).toEqual([coin, form, sure]);
});
