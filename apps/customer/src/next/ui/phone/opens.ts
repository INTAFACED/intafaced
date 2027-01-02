/** How a phone page opens another: as a sheet above the one at `at` (−1 is Home). Null closes what stands above `at`. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import { isDec } from '../../base/dec.ts';
import { drawnAt } from '../../base/larger-text.ts';
import type { MarketId } from '../../plug.ts';
import type { Page } from '../columns/trail.ts';

/** Pages only the phone has: closing a part of a trade, picked by share; selling a coin he owns, from the wallet or from trading. */
export type Extra = { k: 'close'; id: string; market: MarketId; share?: string } | { k: 'sell'; id: string };
export type Any = Page | Extra;
/** `asked`: the words of the comparison the page was chosen from. */
export type Open = (page: Any | null, at?: number, fromId?: number, asked?: string) => void;
/** Reuse the parsed alert price for review, never to set an alert. Payments count dollars and sales count coins. */
export const fills = (p: Page): boolean =>
  p.k === 'pay' || (p.k === 'alert' && !!p.at && isDec(p.at)) || (p.k === 'swap' && !!(p.amount || p.at) && (!p.amount || isDec(p.amount)));
/** "Buy me some bitcoin": the coin is named and no number is, so its form opens and asks how much. A number it couldn't read would be left out in silence.
 * `asks`: it was other money than dollars, and the form says so. */
export const asksMuch = (f: { deed: string; page: Page; asks?: true }, text: string): boolean =>
  f.asks === true || (f.deed === 'buy' && f.page.k === 'swap' && !/\d/.test(text));
export const Opens = createContext<Open>(() => {});
export const useOpens = (): Open => useContext(Opens);

/** Whoever must hear that a page opened: the line over the total goes back to now, so that every form and review stands on the figures of now. */
const opened = new Set<() => void>();
export const onOpen = (f: () => void): (() => void) => {
  opened.add(f);
  return () => {
    opened.delete(f);
  };
};
export const tellOpen = (): void => {
  for (const f of opened) f();
};

/** Runs `f` once no finger is on the glass, so that what opens never takes the tap of the finger that is still there. */
let down = 0;
const waiting: (() => void)[] = [];
if (typeof window !== 'undefined') {
  addEventListener(
    'pointerdown',
    () => {
      down++;
    },
    true,
  );
  const run = (): void => {
    for (const f of waiting.splice(0)) f();
  };
  const up = (): void => {
    down = Math.max(0, down - 1);
    if (!down) requestAnimationFrame(run);
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
  // A page that is put away may never hear that the finger left, and it draws nothing: what waits runs at once.
  const gone = (): void => {
    down = 0;
    run();
  };
  addEventListener('blur', gone);
  addEventListener('pagehide', gone);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) gone();
  });
}
export function afterLift(f: () => void): void {
  if (down) waiting.push(f);
  else f();
}

/** Runs `f` right after the next picture. A page that is put away draws none, so it never waits longer than `most` ms. Calls it off when the returned is called. */
export function afterPicture(f: () => void, most = 100): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const off = (): void => {
      cancelAnimationFrame(frame);
      clearTimeout(t);
      clearTimeout(late);
    },
    run = (): void => {
      off();
      f();
    },
    frame = requestAnimationFrame(() => {
      t = setTimeout(run);
    }),
    late = setTimeout(run, most);
  return off;
}

/**
 * The keyboard while somebody types. An iPhone lays it over the page and leaves the page as tall as it was, and moves what is seen up by `pan`
 * when the field would lie under it; since iOS 26 it calls the window as short as what is left of it all the same, so the page itself is
 * measured. An Android phone makes the page shorter by it. `lift` is what of the page's foot is covered then, and `see`
 * how much of the page can be seen. All three are 0 when nobody types: after the keyboard an iPhone may go on telling a rest of some 24 px.
 */
export interface Keyboard {
  types: boolean;
  lift: number;
  pan: number;
  see: number;
}
/** Less than this is a bar of the browser that came or went, never a keyboard. */
const LEAST = 120;
const NONE: Keyboard = { types: false, lift: 0, pan: 0, see: 0 };
/** `full`: the page's own height, `tallest` the most it had; `seen` and `pan`: how tall the part is that can be seen, and how far down it begins. */
export function keyboardAt(field: boolean, full: number, tallest: number, seen: number, pan: number): Keyboard {
  const over = full - seen;
  if (!field || (over <= LEAST && tallest - full <= LEAST)) return NONE;
  if (over <= LEAST) return { types: true, lift: 0, pan: 0, see: full };
  const by = Math.max(0, Math.min(over, Math.round(pan)));
  return { types: true, lift: Math.round(over - by), pan: by, see: Math.round(seen) };
}
/** What two fingers added to the size in which the page is drawn by itself. 1: nothing. */
export const enlargedBy = (scale: number, drawn: number): number => (scale / drawn > 1.01 ? scale / drawn : 1);
/**
 * How tall the part in sight would be, and how far down it begins, without that: less of the page in sight is no keyboard then. `top`: where the
 * page's own upper edge stands. An iPhone that moved the page up tells it there, or in `offsetTop`, or in both.
 */
export function inSight(v: Pick<VisualViewport, 'height' | 'scale' | 'offsetTop'>, drawn: number, top = 0): [seen: number, pan: number] {
  const by = enlargedBy(v.scale, drawn);
  return [v.height * by, by > 1 ? 0 : Math.max(v.offsetTop, -top)];
}
let keys = NONE,
  tallest = 0,
  rule: HTMLElement | null = null;
/** As tall as every page that is drawn over the whole window, and it stands where they stand. */
const ruler = (): HTMLElement => {
  if (!rule?.isConnected) {
    rule = document.createElement('i');
    rule.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
    document.documentElement.append(rule);
  }
  return rule;
};
const hear = new Set<() => void>();
if (typeof window !== 'undefined') {
  const v = window.visualViewport,
    look = (fromScroll = false): void => {
      const field = !!document.activeElement?.matches('input:not([type=checkbox]),textarea');
      // Plain page scroll with no focused input and no active keyboard cannot open/close a keyboard: skip layout reads.
      if (fromScroll && !field && !keys.types) return;
      const page = ruler(),
        full = page.offsetHeight || innerHeight;
      tallest = Math.max(tallest, full);
      const next = keyboardAt(
        field,
        full,
        tallest,
        ...inSight(v ?? { height: innerHeight, scale: 1, offsetTop: 0 }, drawnAt(), page.getBoundingClientRect().top),
      );
      if (next.types === keys.types && next.lift === keys.lift && next.pan === keys.pan && next.see === keys.see) return;
      keys = next;
      for (const f of hear) f();
    };
  let frame = 0,
    pendingResize = false;
  const schedule = (fromScroll: boolean): void => {
    if (!fromScroll) pendingResize = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const isScroll = !pendingResize;
      pendingResize = false;
      look(isScroll);
    });
  };
  let after: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    setTimeout(() => look(false), 0);
    // What an iPhone moved up for the keyboard it doesn't always move back.
    clearTimeout(after);
    after = setTimeout(() => {
      if (!keys.types && enlargedBy(v?.scale ?? 1, drawnAt()) === 1 && (v?.offsetTop || scrollY)) scrollTo(0, 0);
    }, 360);
  };
  tallest = innerHeight;
  addEventListener('focusin', soon);
  addEventListener('focusout', soon);
  addEventListener('resize', () => schedule(false));
  addEventListener('scroll', () => schedule(true), { passive: true });
  v?.addEventListener('resize', () => schedule(false));
  v?.addEventListener('scroll', () => schedule(true));
  addEventListener('orientationchange', () => {
    tallest = 0;
  });
}
const watch = (f: () => void): (() => void) => {
  hear.add(f);
  return () => {
    hear.delete(f);
  };
};
export const useKeyboard = (): Keyboard =>
  useSyncExternalStore(
    watch,
    () => keys,
    () => NONE,
  );
export const useTyping = (): boolean =>
  useSyncExternalStore(
    watch,
    () => keys.types,
    () => false,
  );

const FORM = new Set<Any['k']>([
  'leave',
  'swap',
  'trade',
  'taken',
  'exit',
  'margin',
  'close',
  'sell',
  'order',
  'send',
  'shift',
  'people',
  'suresell',
  'sure',
  'suremoney',
  'pay',
  'surepay',
  'surewallet',
  'markets',
]);
const MONEY = new Set<Any['k']>(['send', 'shift', 'people', 'suremoney', 'move']);
const PAY = new Set<Any['k']>(['pay', 'surepay', 'paid', 'collect']);
/** The answer that says an order didn't go out, and offers it again. */
const refused = (p: Any | undefined): boolean => p?.k === 'done' && p.out.result === 'refused';
/** An answer that didn't complete: refused or still unanswered. Neither may survive beneath a later receipt for the same market. */
const unsettled = (p: Any | undefined): boolean => p?.k === 'done' && (p.out.result === 'refused' || p.out.result === 'unanswered');
const REVIEW = new Set<Any['k']>(['leave', 'sure', 'suremoney', 'suresell', 'surepay', 'surewallet']),
  ANSWER = new Set<Any['k']>(['done', 'move', 'sold', 'paid', 'fromwallet']);
const coinKey = (raw: string): string =>
  raw
    .replace(/^.*:/, '')
    .replace(/[-@].*$/, '')
    .toUpperCase();
/** Domain-tagged key for a form, review or answer so unrelated flows (e.g. money vs close-all vs wallet sales) never collide on `""`. */
export function about(p: Any): string {
  if (MONEY.has(p.k)) return 'money';
  if (PAY.has(p.k)) return 'pay';
  if (p.k === 'suresell') return `sale:${coinKey(p.ask.asset)}`;
  if (p.k === 'sold') return `sale:${coinKey(p.asset)}`;
  if (p.k === 'sell') return `sell:${coinKey(p.id)}`;
  if (p.k === 'swap') return `order:${coinKey(p.id)}`;
  if (p.k === 'surewallet') return `order:${coinKey(p.ask.coin)}`;
  // Opened from a list, or to look at one from before, it answers no review, and nothing under it goes.
  if (p.k === 'fromwallet') return p.sent ? `order:${coinKey(p.sent)}` : '';
  if (p.k === 'order') return `order:#${p.id}`;
  if (p.k === 'taken') return 'order:taken';
  if (p.k === 'markets') return 'markets';
  if (p.k === 'leave') return 'order:all';
  if ('draft' in p) {
    if ('market' in p.draft && p.draft.market) return `order:${coinKey(p.draft.market)}`;
    if (p.draft.do === 'change order') return `order:#${p.draft.orderId}`;
    if (p.draft.do === 'cancel' && p.draft.orders !== 'all' && p.draft.orders.length === 1) return `order:#${p.draft.orders[0]!}`;
    if (p.draft.do === 'withdraw') return 'order:withdraw';
    return 'order:all';
  }
  if ('market' in p) return `order:${coinKey(p.market)}`;
  return '';
}
const matchesOrder = (o: Any, d: Any): boolean =>
  o.k === 'order' &&
  'draft' in d &&
  ((d.draft.do === 'change order' && d.draft.orderId === o.id) ||
    (d.draft.do === 'cancel' && (d.draft.orders === 'all' || d.draft.orders.includes(o.id))));
function sameAbout(a: Any, b: Any): boolean {
  const ka = about(a),
    kb = about(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.startsWith('sell:') && (kb === `sale:${ka.slice(5)}` || kb === `order:${ka.slice(5)}`)) return true;
  if (kb.startsWith('sell:') && (ka === `sale:${kb.slice(5)}` || ka === `order:${kb.slice(5)}`)) return true;
  return matchesOrder(a, b) || matchesOrder(b, a);
}
/** Resolves the opener sheet by stable `fromId` when provided so a dismissed sheet's async callback never clobbers a newer sheet at its old index. */
export function resolveFrom<T extends { readonly id: number }>(
  keep: readonly T[],
  at: number,
  fromId?: number,
): { from: number; openerLive: boolean } {
  if (fromId !== undefined) {
    const i = keep.findIndex((x) => x.id === fromId);
    if (i >= 0) return { from: i, openerLive: true };
    return { from: keep.length - 1, openerLive: false };
  }
  const from = Math.min(at, keep.length - 1);
  return { from, openerLive: from >= 0 };
}
/** Which sheets from `sheets` stay under `page` when opened from `from`. Enforces single REVIEW per target and prunes stale refused/unanswered receipts anywhere below. */
export function keepUnder<T extends { readonly page: Any }>(
  sheets: readonly T[],
  from: number,
  page: Any,
  openerLive = from >= 0 && from < sheets.length,
): readonly T[] {
  const limit = Math.max(0, Math.min(sheets.length, from + 1)),
    opener = openerLive ? sheets[from]?.page : undefined;
  // At most one REVIEW sheet per market/domain; the next retry also takes the place of any refusal for the same market anywhere below.
  if (REVIEW.has(page.k))
    return sheets
      .slice(0, limit)
      .filter(
        (x) => !(REVIEW.has(x.page.k) && sameAbout(x.page, page)) && !(page.k === 'sure' && refused(x.page) && sameAbout(x.page, page)),
      );
  if (!ANSWER.has(page.k)) return sheets.slice(0, limit);
  // What was sent is over: its form goes away under it, so that putting the receipt away leads back to where it began.
  const over = (p: Any): boolean => FORM.has(p.k) || unsettled(p);
  let end: number;
  if (opener && REVIEW.has(opener.k) && sameAbout(opener, page)) {
    end = from;
    while (
      end > 0 &&
      over(sheets[end - 1]!.page) &&
      (sheets[end - 1]!.page.k === 'markets' || sheets[end - 1]!.page.k === 'taken' || sameAbout(sheets[end - 1]!.page, page))
    )
      end--;
  } else {
    // Its review was put away before the answer came. The form of the same order is over all the same; one for something else is somebody's own work.
    end = limit;
    while (end > 0 && over(sheets[end - 1]!.page) && sameAbout(sheets[end - 1]!.page, page)) end--;
  }
  // No refused/unanswered receipt or stale review for the same market may survive anywhere beneath a later receipt (even across `coin` sheets).
  return sheets.slice(0, end).filter((x) => !((unsettled(x.page) || REVIEW.has(x.page.k)) && sameAbout(x.page, page)));
}
/** Structural shape of a sheet entry in the phone stack. */
export interface StackSheet<L = null> {
  id: number;
  page: Any;
  out: boolean;
  line: L;
}
/** Pure phone sheet stack transition for opening `page` from `(at, fromId)`. */
export function applyOpen<L = null>(
  stack: readonly StackSheet<L>[],
  page: Any,
  at: number,
  fromId: number | undefined,
  /** Null: what was asked is over and its answer stands in the row at the foot, so its sheets go and none comes. */
  make: ((page: Any) => StackSheet<L>) | null,
): readonly StackSheet<L>[] {
  const keep = stack.filter((x) => !x.out),
    { from, openerLive } = resolveFrom(keep, at, fromId),
    stands = fromId === undefined || openerLive ? keep[from + 1] : undefined;
  // The same trade under its own address: nothing moves.
  if (page.k === 'deal' && stands?.page.k === 'deal' && stands.page.market === page.market)
    return stack.map((x) => (x === stands ? { ...x, page } : x));
  // Re-opening the exact same review sheet already mounted keeps it in place instead of unmounting an in-flight review.
  if (REVIEW.has(page.k)) {
    const sameAt = openerLive && keep[from] && JSON.stringify(keep[from]!.page) === JSON.stringify(page) ? from : -1;
    const sameNext = stands && JSON.stringify(stands.page) === JSON.stringify(page) ? from + 1 : -1;
    const hit = sameAt >= 0 ? sameAt : sameNext;
    if (hit >= 0) {
      if (hit === keep.length - 1) return stack;
      const stays = new Set(keep.slice(0, hit + 1).map((x) => x.id));
      return stack.map((x) => (x.out || stays.has(x.id) ? x : { ...x, out: true }));
    }
  }
  const base = keepUnder(keep, from, page, openerLive);
  // What it takes the place of goes down while it comes up. Where it stands under those already, they only go down.
  const stays = new Set(base.map((x) => x.id)),
    left = stack.map((x) => (x.out || stays.has(x.id) ? x : { ...x, out: true }));
  if (!make) return left;
  if (base.at(-1) && JSON.stringify(base.at(-1)!.page) === JSON.stringify(page)) return base.length === keep.length ? stack : left;
  return [...left, make(page)];
}
/** How many of the sheets stay under a page that is opened from the one at `from`. */
export function staysUnder(sheets: readonly Any[], from: number, page: Any): number {
  return keepUnder(
    sheets.map((p) => ({ page: p })),
    from,
    page,
  ).length;
}
