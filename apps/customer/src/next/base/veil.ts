/**
 * Amounts under a veil: after one press nobody can read over a shoulder what somebody has. The veil lies over the page and not in its screens. Whatever
 * is written there goes through it before it is painted, so a screen that is built later is covered too, without knowing of it.
 *
 * It covers every figure in dollars and every amount of a coin. Percentages, times and prices without a dollar sign stay. So does everything in a part with
 * one of the classes below, because there somebody reads an amount to confirm it, and everything under `data-open`: a part where something is typed, or a
 * sum of the whole market that is written in dollars. A figure that is somebody's own and stands without its coin says so with `data-own`.
 *
 * An address, a key and a recovery code are no amounts. A sign of theirs that is covered is copied down wrong, and then the money or the account is gone, so
 * the veil leaves them alone: they stand in a `code`, or in a part whose class names them.
 */
import { useSyncExternalStore } from 'react';

const DOTS = '••••';
/** Stands where cents stood behind the dots: nothing to see, and no word that a screen writes itself. */
const GONE = '\u200b';
/** Where amounts are confirmed. */
export const STAYS_OPEN = ['form', 'review', 'sure', 'receipt'] as const;
/** What is copied down sign by sign. */
export const COPIED = ['code', '[class*="address"]', '[class*="codes"]'] as const;
const OPEN = ['[data-open]', 'textarea', 'script', 'style', ...COPIED, ...STAYS_OPEN.map((name) => `.${name}`)].join();
/** What somebody hears or sees of an element besides its text. */
const SAID = ['aria-label', 'aria-valuetext', 'title', 'placeholder'] as const;

const FIGURE = String.raw`\d(?:[\d,]*\d)?(?:\.\d+)?`;
/** The short name of a coin. Hours, measures, countries and the zones of a clock are written alike and are none. */
const COIN = String.raw`(?!(?:UTC|GMT|AM|PM|TP|SL|PNL|ROE|APR|APY|MAX|MIN|TOP|OF|US|USA|EU|UK|AI|ETF)\b)(?:[a-z]{0,3}[A-Z][A-Z0-9]{1,11}e?|1INCH|0G|[SWFG])\b`;
/** Names with a figure of their own: "S&P 500". */
const NAMED = String.raw`(?<!\b(?:S&P|Tech|Russell|Nikkei|Dow|DAX|Stoxx|Nasdaq|Hang Seng|Hong Kong|Japan|Korea|China|Germany|France|Europe|UK|US)\s)`;
/** Where a figure begins that is no part of a word, a time or an address (`0x12AB…`). */
const ALONE = String.raw`(?<![\d.,:$/A-Za-z…])(?!0x[\dA-Fa-f])`;
const MONEY = new RegExp(String.raw`(\$\s?)${FIGURE}[KMBT]?`, 'g');
const COINS = new RegExp(String.raw`${ALONE}${NAMED}${FIGURE}[KMB]?(?=\s?${COIN})`, 'g');
/** An amount whose coin is said elsewhere: "0.5 at 1,560", "0.5 done", "Long 0.5", "fee 0.02". A share and how often a trade is lifted ("Long 3×") are none. */
const SIZES = new RegExp(
  String.raw`${ALONE}${FIGURE}(?=\s(?:at\s[\d$]|done\b|filled\b|is\sstill\sopen))|(?<=\b(?:long|short|buy|sell|bought|sold|fees?)\s)${FIGURE}(?![\d.,]*\s?[×x%])`,
  'gi',
);
const STARTS_WITH_COIN = new RegExp(String.raw`^\s*${COIN}`);
const FIRST = new RegExp(String.raw`^(\s*[+−-]?)${FIGURE}[KMBT]?`);
/** A figure with nothing beside it but its sign. */
const ONLY = new RegExp(String.raw`^(\s*[+−-]?)${FIGURE}[KMB]?(\s*)$`);
/** The cents of a sum, written smaller behind it. */
const CENTS = /^\s*\.\d+\s*$/;
const EVERY = new RegExp(FIGURE, 'g');

/** A line of words with its amounts covered. */
export const cover = (words: string): string =>
  /\d/.test(words) ? words.replace(MONEY, `$1${DOTS}`).replace(COINS, DOTS).replace(SIZES, DOTS) : words;

// ---------------------------------------------------------------- what stands beside a figure

const INLINE: ReadonlySet<string> = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'DATA', 'BDI', 'U', 'S']);
/** What is written right before or after a piece of text: "0.5" and "BTC" are often two pieces of one amount. */
function beside(text: Text, way: 'previousSibling' | 'nextSibling'): string {
  const next = (from: Node): string | null => {
    for (let one = from[way]; one; one = one[way]) {
      const words = one.nodeType === Node.COMMENT_NODE ? '' : (one.textContent ?? '').replace(GONE, '');
      if (words.trim()) return words;
    }
    return null;
  };
  const here = next(text);
  if (here !== null) return here;
  const box = text.parentElement;
  return box && INLINE.has(box.tagName) ? (next(box) ?? '') : '';
}
function coverText(text: Text, raw: string, own: boolean): string {
  if (!/\d/.test(raw)) return raw;
  if (own) return raw.replace(EVERY, DOTS);
  const before = beside(text, 'previousSibling');
  if (CENTS.test(raw) && /\$\s*(?:••••|[\d,]+)\s*$/.test(before)) return GONE;
  let words = cover(raw);
  if (FIRST.test(words) && /\$\s*$/.test(before)) words = words.replace(FIRST, `$1${DOTS}`);
  if (ONLY.test(words) && STARTS_WITH_COIN.test(beside(text, 'nextSibling'))) words = words.replace(ONLY, `$1${DOTS}$2`);
  return words;
}

// ---------------------------------------------------------------- the page

/** What really stands there, for everything that is covered now. */
const texts = new WeakMap<Text, { raw: string; shown: string }>();
const sayings = new WeakMap<Element, Map<string, { raw: string; shown: string }>>();

function overText(text: Text, open: boolean, own: boolean): void {
  const now = text.nodeValue ?? '',
    was = texts.get(text),
    raw = was && was.shown === now ? was.raw : now,
    shown = open ? raw : coverText(text, raw, own);
  if (shown === raw) texts.delete(text);
  else texts.set(text, { raw, shown });
  if (shown !== now) text.nodeValue = shown;
}
function overSaid(of: Element, open: boolean): void {
  for (const name of SAID) {
    const now = of.getAttribute(name);
    if (now === null) continue;
    const kept = sayings.get(of) ?? new Map<string, { raw: string; shown: string }>(),
      was = kept.get(name),
      raw = was && was.shown === now ? was.raw : now,
      shown = open ? raw : cover(raw);
    if (shown === raw) kept.delete(name);
    else kept.set(name, { raw, shown });
    if (kept.size) sayings.set(of, kept);
    if (shown !== now) of.setAttribute(name, shown);
  }
}
/** `lifted`: the veil goes, and everything says again what it really says. */
function over(of: Node, lifted: boolean): void {
  const root = of instanceof Element ? of : of.parentElement;
  if (!root) return;
  const walk = (one: Element, open: boolean, own: boolean): void => {
    overSaid(one, open);
    for (let child = one.firstChild; child; child = child.nextSibling)
      if (child instanceof Text) overText(child, open, own);
      else if (child instanceof Element) walk(child, open || child.matches(OPEN), own || child.hasAttribute('data-own'));
  };
  walk(root, lifted || root.closest(OPEN) !== null, root.closest('[data-own]') !== null);
}

// ---------------------------------------------------------------- what is painted

const INK = ['fillText', 'strokeText'] as const;
let plainInk: Pick<CanvasRenderingContext2D, (typeof INK)[number] | 'measureText'> | null = null;
/** Words on a canvas are painted by the same few calls everywhere, so they are covered there. */
function ink(on: boolean): void {
  if (typeof CanvasRenderingContext2D === 'undefined') return;
  const pen = CanvasRenderingContext2D.prototype;
  if (!on) {
    if (plainInk) Object.assign(pen, plainInk);
    plainInk = null;
    return;
  }
  if (plainInk) return;
  const plain = (plainInk = { fillText: pen.fillText, strokeText: pen.strokeText, measureText: pen.measureText });
  const said = (of: CanvasRenderingContext2D, words: string): string => (of.canvas.closest(OPEN) ? words : cover(words));
  for (const call of INK)
    pen[call] = function (this: CanvasRenderingContext2D, words, x, y, most) {
      if (most === undefined) plain[call].call(this, said(this, words), x, y);
      else plain[call].call(this, said(this, words), x, y, most);
    };
  pen.measureText = function (this: CanvasRenderingContext2D, words) {
    return plain.measureText.call(this, said(this, words));
  };
}

// ---------------------------------------------------------------- the veil

let on = false;
let looks: MutationObserver | null = null;
const watchers = new Set<() => void>();
const WHAT: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: [...SAID, 'data-open'],
};

function turn(next: boolean): void {
  if (on === next) return;
  on = next;
  ink(next);
  looks?.disconnect();
  looks = null;
  over(document.body, !next);
  if (next) {
    // It hears of a change before the page is painted, so no figure is seen for a moment.
    looks = new MutationObserver((changes) => {
      const parts = new Set<Element>();
      for (const { target, type, attributeName } of changes) {
        const part = target instanceof Element ? target : target.parentElement;
        if (!part?.isConnected) continue;
        if (type === 'attributes' && attributeName !== 'data-open') overSaid(part, part.closest(OPEN) !== null);
        else parts.add(part);
      }
      for (const part of parts) over(part, false);
      looks?.takeRecords();
    });
    looks.observe(document.body, WHAT);
  }
  watchers.forEach((tell) => tell());
}
export const veil = {
  on: (): boolean => on,
  /** For what draws by itself: it draws once more. */
  watch: (tell: () => void): (() => void) => {
    watchers.add(tell);
    return () => void watchers.delete(tell);
  },
};
/** For a figure that is written in pieces, digit by digit: it covers itself. */
export function useCovered(words: string): string {
  return useSyncExternalStore(veil.watch, veil.on) ? cover(words) : words;
}
/** For a figure of the whole market that is painted: on a canvas nothing can say `data-open`. A mark nobody sees keeps it from being covered. */
export const uncovered = (words: string): string => words.replace(/\$/g, '$\u200b');
/** Lays the veil whenever the person wants it, from before the first draw. What it returns takes it away. */
export function openVeil(wants: { read(): boolean; watch(tell: () => void): () => void }): () => void {
  const look = (): void => turn(wants.read());
  const off = wants.watch(look);
  look();
  return () => {
    off();
    turn(false);
  };
}
