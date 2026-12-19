import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { navigate } from '../../app/location';
import {
  actionById,
  exists,
  keyOf,
  nameOf,
  openOf,
  pageActions,
  rankedActions,
  thingId,
  thingOf,
  thingOfSpec,
  togglePageKeys,
  type FormSpec,
  type Thing,
  ROWS,
} from './actions';
import { plain } from './find';
import { areaOf, search, type Result, rowById } from './search';
import { TRIAL } from './trial';
import { getMine, keepSearch, setMine, suggestWord, used, pinOf } from './mine';
import { isShown } from './shown';
import { ACTION_KEYS, createMessages, type MessageAction, type Note, type Toast } from './messages';
import { getWorld, readPrices, type Word } from './store';
import { charOf, digitOf } from './keyboard';
import { needsAmount, planOf, type Outcome, type Plan } from './plan';
import { watchPointer } from './pointer';

export type View = { v: 'list' } | { v: 'form'; spec: FormSpec } | { v: 'review'; spec: FormSpec };

export type Menu = {
  thing: Thing;
  typed: string;
  at: number;
  set?: 'word' | 'key';
  action?: string;
  first?: string;
  row?: string;
  from?: Menu;
};
export type PageMenu = { thing: Thing; x: number; y: number; at: number };

export type HostPhase = 'idle' | 'sending' | 'done' | 'refused' | 'unknown';
export type FormHost = {
  phase: HostPhase;
  submissionKey: string | null;
  error: string | null;
  enterHeld: boolean;
  outcomes?: readonly Outcome[];
};

export type Ui = {
  open: boolean;
  stack: View[];
  query: string;
  at: number | null;
  menu: Menu | null;
  page: PageMenu | null;
  toasts: Toast[];
  note: Note | null;
  bar: boolean;
  grown: boolean;
  mod: boolean;
  left: FormSpec | null;
  context: Thing | null;
  wantMenu: boolean;
  host: FormHost;
  busy: boolean;
  fontsReady: boolean;
};

const IDLE_HOST: FormHost = { phase: 'idle', submissionKey: null, error: null, enterHeld: false };
const initialFontsReady = () => (typeof document === 'undefined' || !('fonts' in document) ? true : document.fonts.status === 'loaded');

let ui: Ui = {
  open: false,
  stack: [{ v: 'list' }],
  query: '',
  at: null,
  menu: null,
  page: null,
  toasts: [],
  note: null,
  bar: false,
  grown: false,
  mod: false,
  left: null,
  context: null,
  wantMenu: false,
  host: IDLE_HOST,
  busy: false,
  fontsReady: initialFontsReady(),
};

const listeners = new Set<() => void>();
export const getUi = () => ui;
let rowChosen = false;
export const isLeaving = () => rowChosen;

export const useUi = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getUi,
    getUi,
  );
export const setUi = (next: Partial<Ui>) => {
  const before = ui;
  ui = { ...ui, ...next };
  if (ui.open !== before.open) messages.moved();
  if (!ui.menu !== !before.menu) messages.menuMoved(Boolean(ui.menu));
  for (const listener of listeners) listener();
};
export const messages = createMessages(getUi, (next) => setUi(next));
const top = () => ui.stack.at(-1)!;

const SECRET_KEYS = /(password|passphrase|secret|token|seed|mnemonic|private|pin|otp|totp|cvv|code)/i;

type DraftValue = {
  amount?: string;
  unit?: 'usdc' | 'coin';
  method?: 'bank' | 'crypto';
  takeProfit?: string;
  stopLoss?: string;
  from?: string;
  to?: string;
};

const drafts = new Map<string, DraftValue>();
const draftKey = (s: FormSpec) => {
  if (s.form === 'trade') return s.market === 'perp' ? '' : `trade:${s.side}:${s.coin}`;
  if (s.form === 'move') return `move:${s.from}`;
  if (s.form === 'deposit' || s.form === 'withdraw') return s.form;
  if (s.form === 'convert') return `convert:${s.from}:${s.to}`;
  if (s.form === 'protect') return `protect:${s.symbol}`;
  if (s.form === 'alert') return `alert:${s.coin}`;
  return '';
};

export function sanitizeDraft(raw: Record<string, unknown>): DraftValue {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SECRET_KEYS.test(k)) continue;
    if (typeof v === 'string') clean[k] = v;
  }
  return clean as DraftValue;
}

const withDraft = (s: FormSpec): FormSpec => {
  const kept = drafts.get(draftKey(s));
  if (!kept || !needsAmount(s) || s.form === 'flatten' || s.form === 'cancel') return s;
  if (s.form === 'protect') {
    return {
      ...s,
      takeProfit: s.takeProfit || kept.takeProfit || '',
      stopLoss: s.stopLoss || kept.stopLoss || '',
    };
  }
  if (s.form === 'trade' && s.market === 'perp') return s;
  if (s.form !== 'close' && s.form !== 'reverse' && !s.amount && kept.amount) {
    if (s.form === 'trade') return { ...s, amount: kept.amount, unit: s.unit ?? kept.unit };
    if (s.form === 'deposit' || s.form === 'withdraw') return { ...s, amount: kept.amount, method: s.method ?? kept.method };
    return { ...s, amount: kept.amount };
  }
  return s;
};

function saveDraft(spec: FormSpec) {
  const key = draftKey(spec);
  if (!key) return;
  if (spec.form === 'protect') {
    drafts.set(key, sanitizeDraft({ takeProfit: spec.takeProfit ?? '', stopLoss: spec.stopLoss ?? '' }));
  } else if ('amount' in spec) {
    drafts.set(
      key,
      sanitizeDraft({
        amount: spec.amount ?? '',
        unit: spec.form === 'trade' ? spec.unit : undefined,
        method: spec.form === 'deposit' || spec.form === 'withdraw' ? spec.method : undefined,
      }),
    );
  }
}

export const getDraft = (spec: FormSpec) => drafts.get(draftKey(spec)) ?? null;

function thingAt(el: Element | null): Thing | null {
  const id =
    el?.closest<HTMLElement>('[data-thing]')?.dataset.thing ??
    el?.closest('tr')?.querySelector<HTMLElement>('[data-thing-row]')?.dataset.thingRow;
  const t = id ? thingOf(id) : null;
  return t && exists(t) ? t : null;
}

export function thingOnPage(): Thing | null {
  const chosen = thingAt(document.activeElement);
  if (chosen) return chosen;
  const coin = /^\/coin\/([A-Za-z0-9]+)/.exec(location.pathname)?.[1]?.toUpperCase();
  const symbol = location.pathname.startsWith('/trade/futures') ? new URLSearchParams(location.search).get('symbol') : null;
  const t: Thing | null = coin ? { kind: 'coin', coin } : symbol ? { kind: 'coin', coin: symbol.split('-')[0]! } : null;
  return t && exists(t) ? t : null;
}

let portalEl: HTMLDivElement | null = null;
let listInputEl: HTMLInputElement | null = null;
let menuInputEl: HTMLInputElement | null = null;
let reviewEl: HTMLElement | null = null;
let reviewPaintToken = 0;
let reviewRaf1 = 0;
let reviewRaf2 = 0;
let reviewPaintedAt: number | null = null;

function resetReviewPaint() {
  reviewPaintToken += 1;
  if (reviewRaf1 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(reviewRaf1);
  if (reviewRaf2 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(reviewRaf2);
  reviewRaf1 = 0;
  reviewRaf2 = 0;
  reviewPaintedAt = null;
}

export const REVIEW_ARM_MS = 300;
export function getReviewPaintedAt(): number | null {
  return reviewPaintedAt;
}

export function registerReviewHost(el: HTMLElement | null) {
  if (el === reviewEl) return;
  reviewEl = el;
  resetReviewPaint();
  if (!el || typeof requestAnimationFrame !== 'function') return;
  const token = reviewPaintToken;
  reviewRaf1 = requestAnimationFrame(() => {
    reviewRaf1 = 0;
    if (token !== reviewPaintToken || !ui.open || !reviewEl?.isConnected) return;
    reviewRaf2 = requestAnimationFrame((frameTime) => {
      reviewRaf2 = 0;
      if (token !== reviewPaintToken || !ui.open || !reviewEl?.isConnected) return;
      reviewPaintedAt = Math.max(frameTime, performance.now());
    });
  });
}

export function registerPortal(el: HTMLDivElement | null) {
  portalEl = el;
}

export function registerListInput(el: HTMLInputElement | null) {
  listInputEl = el;
  if (el && !mounted) markMounted();
}

export function registerMenuInput(el: HTMLInputElement | null) {
  menuInputEl = el;
  if (el && ui.open && ui.menu) el.focus({ preventScroll: true });
}

let returnTo: HTMLElement | null = null;
const remember = () => {
  if (!ui.open && !ui.page)
    returnTo = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
};

const STALE_ON_OPEN_MS = 25_000;
export const KEEP_SEARCH_MS = 90_000;
export const CLEAR_AFTER_ACTION_MS = 15_000;
export const boxClock = { now: () => performance.now() };
const JUST_RAN_MS = 2_000;
let keptSearch: { query: string; at: number | null; grown: boolean; until: number } | null = null;

let ranAt = -Infinity;
let ranOn: string | null = null;
export const tookAway = (thing: string) => {
  ranAt = boxClock.now();
  ranOn = thing;
};
export const justTookAway = (thing: string) => ranOn === thing && boxClock.now() - ranAt < JUST_RAN_MS;

export function openBox(typed = '', view?: View) {
  navToken += 1;
  rowChosen = false;
  resetReviewPaint();
  remember();
  if (!ui.open) ranAt = -Infinity;
  const kept = !typed && keptSearch && boxClock.now() < keptSearch.until ? keptSearch : null;
  if (keptSearch && boxClock.now() >= keptSearch.until) keepSearch(keptSearch.query);
  keptSearch = null;
  const query = kept ? kept.query : typed;
  const context = ui.open ? ui.context : thingOnPage();
  if (performance.now() - getWorld().readAt > STALE_ON_OPEN_MS) void refreshPrices(!view && !query.trim());
  if (portalEl) {
    portalEl.dataset.open = 'true';
    portalEl.inert = false;
    portalEl.removeAttribute('aria-hidden');
  }
  const nextView = view ?? { v: 'list' };
  flushSync(() =>
    setUi({
      open: true,
      stack: [nextView],
      query,
      at: kept ? kept.at : null,
      menu: null,
      page: null,
      grown: kept ? kept.grown : false,
      mod: false,
      context,
      host: ui.host.phase === 'unknown' ? ui.host : IDLE_HOST,
    }),
  );
  if (nextView.v === 'list' && listInputEl) {
    listInputEl.focus({ preventScroll: true });
    const end = query.length;
    listInputEl.setSelectionRange(kept ? 0 : end, end);
  }
}

export const LEFT_OPEN_MS = 10 * 60_000;
let leftAt = 0;
export const leftOpen = (): FormSpec | null => (ui.left && performance.now() - leftAt < LEFT_OPEN_MS ? ui.left : null);

export function closeBox(restore = true, clear = false) {
  startedFrom = null;
  navToken += 1;
  rowChosen = false;
  resetReviewPaint();
  if (ui.open) {
    const now = boxClock.now();
    const keepFor = now - ranAt < JUST_RAN_MS ? CLEAR_AFTER_ACTION_MS : KEEP_SEARCH_MS;
    if (clear) keepSearch(ui.query);
    keptSearch = clear ? null : { query: ui.query, at: ui.at, grown: ui.grown, until: now + keepFor };
  }
  const now = top();
  const leaving = (now.v === 'form' || now.v === 'review') && needsAmount(now.spec) && hasDraftInput(now.spec);
  if (leaving) leftAt = performance.now();
  const left = leaving ? now.spec : leftOpen();
  if (portalEl) {
    delete portalEl.dataset.open;
    portalEl.inert = true;
    portalEl.setAttribute('aria-hidden', 'true');
  }
  flushSync(() =>
    setUi({
      open: false,
      stack: [{ v: 'list' }],
      query: '',
      at: null,
      menu: null,
      page: null,
      grown: false,
      mod: false,
      wantMenu: false,
      left,
      host: ui.host.phase === 'unknown' ? ui.host : IDLE_HOST,
    }),
  );
  if (restore && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
}

function hasDraftInput(spec: FormSpec): boolean {
  if (spec.form === 'protect') return Boolean(spec.takeProfit || spec.stopLoss);
  return 'amount' in spec && Boolean(spec.amount);
}

export function backToRoot() {
  resetReviewPaint();
  keepSearch(ui.query);
  recalling = null;
  flushSync(() =>
    setUi({
      stack: [{ v: 'list' }],
      query: '',
      at: null,
      grown: false,
      menu: null,
      host: ui.host.phase === 'unknown' ? ui.host : IDLE_HOST,
    }),
  );
  listInputEl?.focus({ preventScroll: true });
}

export function back() {
  if (ui.menu?.typed) return setUi({ menu: { ...ui.menu, typed: '', at: 0 } });
  if (ui.menu?.from) return setUi({ menu: ui.menu.from });
  if (ui.menu) {
    flushSync(() => setUi({ menu: null }));
    if (top().v === 'list' && listInputEl) {
      listInputEl.focus({ preventScroll: true });
      listInputEl.select();
    }
    return;
  }
  if (ui.stack.length > 1) {
    resetReviewPaint();
    flushSync(() =>
      setUi({
        stack: ui.stack.slice(0, -1),
        host: ui.host.phase === 'unknown' ? ui.host : IDLE_HOST,
      }),
    );
    if (top().v === 'list') {
      listInputEl?.focus({ preventScroll: true });
      listInputEl?.select();
    }
    return;
  }
  if (ui.stack[0]!.v === 'list' && ui.query) {
    keepSearch(ui.query);
    return setUi({ query: '', at: null, grown: false });
  }
  if (ui.stack[0]!.v === 'list' && ui.grown) return setUi({ grown: false, at: null });
  closeBox();
}

export const push = (view: View, enterHeld = false) => {
  resetReviewPaint();
  flushSync(() =>
    setUi({
      stack: [...ui.stack, view],
      menu: null,
      host: view.v === 'review' ? { ...IDLE_HOST, enterHeld } : ui.host.phase === 'unknown' ? ui.host : IDLE_HOST,
    }),
  );
};

export function openForm(spec: FormSpec, review = false, enterHeld = false) {
  if (spec.form === 'trade' && spec.market === 'perp' && !spec.size.trim()) {
    const text = `${spec.side === 'buy' ? 'long' : 'short'} ${spec.coin.toLowerCase()} `;
    if (!ui.open) return openBox(text);
    flushSync(() => setUi({ stack: [{ v: 'list' }], query: text, at: null, menu: null, grown: false, host: IDLE_HOST }));
    listInputEl?.focus({ preventScroll: true });
    return;
  }
  const full = withDraft(spec);
  const view: View = { v: !needsAmount(full) || review ? 'review' : 'form', spec: full };
  if (ui.open) push(view, enterHeld);
  else openBox('', view);
}

const OFTEN_ROW: Partial<Record<FormSpec['form'], string>> = {
  trade: 'g:trade',
  move: 'g:move',
  deposit: 'g:deposit',
  withdraw: 'g:withdraw',
  convert: 'g:convert',
  alert: 'g:alert',
};
let startedFrom: string | null = null;
const countHere = (row: string) => used(`${areaOf(location.pathname)}/${row}`);
function openAction(spec: FormSpec) {
  const row = OFTEN_ROW[spec.form];
  if (row && row !== startedFrom) countHere(row);
  startedFrom = null;
  openForm(spec);
}

export function editForm(spec: FormSpec) {
  saveDraft(spec);
  setUi({
    stack: [...ui.stack.slice(0, -1), { v: 'form', spec }],
    host: ui.host.error ? { ...ui.host, error: null } : ui.host,
  });
}

let recalling: { at: number; text: string } | null = null;
export const isRecalling = () => recalling !== null && recalling.text === ui.query;
export function recall(step: 1 | -1): boolean {
  const { recent } = getMine();
  const from = isRecalling() ? recalling!.at : ui.query === '' && step === 1 && recent.length ? -1 : null;
  if (from === null) return false;
  const at = from + step;
  if (at >= recent.length) return true;
  recalling = at < 0 ? null : { at, text: recent[at]! };
  setUi({ query: recalling?.text ?? '', at: null, grown: false });
  return true;
}

export function setQuery(next: string) {
  recalling = null;
  if (/^\S+ $/.test(next)) {
    const token = next.slice(0, -1).toLowerCase();
    const word = getMine().words.find((w) => w.word === token);
    const t = word && thingOf(word.thing);
    const a = word && actionById(word.action);
    if (word && t && a && 'form' in a && a.form) {
      openAction(a.form(t));
      return;
    }
  }
  setUi({ query: next, at: null, menu: null, grown: false });
}

export function dismissHostError() {
  setUi({ host: { ...ui.host, phase: ui.host.phase === 'refused' ? 'idle' : ui.host.phase, error: null } });
}

function intentKeyOf(spec: FormSpec): string {
  const base = `${spec.form}:${thingId(thingOfSpec(spec))}`;
  const detail =
    spec.form === 'trade' && spec.market === 'perp'
      ? `perp:${spec.side}:${spec.size}:${spec.leverage}:${spec.type}:${spec.price ?? ''}:${spec.reduceOnly ? 'reduce' : ''}`
      : spec.form === 'trade'
        ? `${spec.side}:${spec.amount ?? ''}:${spec.unit ?? ''}`
        : spec.form === 'close'
          ? spec.part
          : spec.form === 'protect'
            ? `${spec.takeProfit ?? ''}:${spec.stopLoss ?? ''}`
            : spec.form === 'reverse'
              ? 'flip'
              : spec.form === 'move'
                ? `${spec.from}:${spec.amount ?? ''}`
                : spec.form === 'deposit' || spec.form === 'withdraw'
                  ? `${spec.method ?? 'bank'}:${spec.amount ?? ''}`
                  : spec.form === 'convert'
                    ? `${spec.from}:${spec.to}:${spec.amount ?? ''}`
                    : spec.form === 'alert'
                      ? `${spec.amount ?? ''}`
                      : spec.form === 'cancel'
                        ? spec.id
                        : 'all';
  return `trial:${base}:${detail}`;
}

function submissionKeyOf(spec: FormSpec): string {
  return `${intentKeyOf(spec)}:v${getWorld().version}`;
}

let lastCommitKey: string | null = null;
let lastCommitAt = 0;

const COUNTS: Record<FormSpec['form'], (s: FormSpec) => [string, string] | null> = {
  trade: (s) => (s.form === 'trade' ? [s.side, `coin:${s.coin}`] : null),
  close: (s) => (s.form === 'close' ? [`close-${s.part}`, `position:${s.symbol}`] : null),
  protect: (s) => (s.form === 'protect' ? ['protect', `position:${s.symbol}`] : null),
  reverse: (s) => (s.form === 'reverse' ? ['reverse', `position:${s.symbol}`] : null),
  move: (s) => (s.form === 'move' ? ['move', `balance:${s.from}`] : null),
  deposit: () => ['deposit', 'balance:spot'],
  withdraw: () => ['withdraw', 'balance:spot'],
  convert: (s) => (s.form === 'convert' ? ['convert', s.from === 'USDC' ? 'balance:spot' : `coin:${s.from}`] : null),
  alert: (s) => (s.form === 'alert' ? ['alert', `coin:${s.coin}`] : null),
  cancel: () => null,
  flatten: () => null,
};

export function submitReview(spec: FormSpec, shownPlan: Plan, eventTimeStamp: number): boolean {
  const current = top();
  if (current.v !== 'review') return false;
  if (!Number.isFinite(eventTimeStamp) || reviewPaintedAt === null || eventTimeStamp - reviewPaintedAt < REVIEW_ARM_MS) return false;
  if (ui.host.phase === 'sending' || ui.host.phase === 'unknown' || ui.host.phase === 'done' || ui.host.enterHeld) return false;
  if (JSON.stringify(current.spec) !== JSON.stringify(spec)) return false;
  const fresh = planOf(current.spec);
  if (!fresh || fresh.problem !== null || shownPlan.problem !== null) {
    const msg = fresh?.problem || shownPlan.problem || 'This action can no longer be completed as shown.';
    setUi({ host: { ...ui.host, phase: 'refused', error: msg } });
    sayError(shownPlan.title, msg);
    return false;
  }
  const intent = intentKeyOf(current.spec);
  const key = submissionKeyOf(current.spec);
  const now = performance.now();
  if (lastCommitKey === intent && now - lastCommitAt < 1_000) return false;
  lastCommitKey = intent;
  lastCommitAt = now;
  setUi({ host: { phase: 'sending', submissionKey: key, error: null, enterHeld: false } });
  let outcomes: readonly Outcome[] | undefined;
  try {
    outcomes = shownPlan.commit(key) ?? undefined;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Something went wrong while confirming.';
    setUi({ host: { phase: 'refused', submissionKey: key, error: msg, enterHeld: false } });
    sayError(shownPlan.title, msg);
    return false;
  }
  if (outcomes) return settleOutcomes(current.spec, shownPlan, key, outcomes);
  tellDemoOrder(key, current.spec);
  sayDone(shownPlan.done.title, shownPlan.done.sub);
  finished(current.spec);
  const done = COUNTS[current.spec.form](current.spec);
  const offer = done && didIt(...done);
  if (offer) tellResult(null, offer);
  return true;
}

function settleOutcomes(spec: FormSpec, shownPlan: Plan, key: string, outcomes: readonly Outcome[]): boolean {
  const closed = outcomes.filter((o) => o.status === 'closed');
  for (const o of closed) tellDemoOrder(o.key, spec);
  if (closed.length === outcomes.length) {
    sayDone(shownPlan.done.title, shownPlan.done.sub);
    finished(spec);
    return true;
  }
  if (closed.length) sayDone(`Closed ${closed.length} of ${outcomes.length} positions`, closed.map((o) => o.label).join(', '));
  const rest = outcomes.filter((o) => o.status !== 'closed');
  const msg = `${rest.map((o) => `${o.label}: ${o.status}`).join('; ')}. Nothing is sent again from this review.`;
  setUi({ host: { phase: 'done', submissionKey: key, error: msg, enterHeld: false, outcomes } });
  sayError(shownPlan.title, msg);
  return closed.length > 0;
}

function finished(spec: FormSpec) {
  drafts.delete(draftKey(spec));
  ui = { ...ui, left: null, stack: [{ v: 'list' }], host: IDLE_HOST };
  closeBox(true, true);
}

export function say(title: string, sub?: string, actions?: readonly MessageAction[]) {
  messages.tell({ title, sub, tone: 'ok', actions }, (x) => Boolean(x.done || x.sticky));
}

function sayDone(title: string, sub?: string) {
  messages.tell({ title, sub, tone: 'ok', done: true }, (x) => Boolean(x.done || x.sticky));
}

function sayError(title: string, sub?: string) {
  const others = ui.toasts.filter((x) => !x.done).slice(-2);
  messages.tell({ title, sub, tone: 'error', sticky: true }, (x) => x.done || others.includes(x));
}

function sayFailed(title: string, sub: string, actions: readonly MessageAction[]) {
  messages.tell({ title, sub, tone: 'error', actions }, (x) => Boolean(x.done || x.sticky));
}

type End = { title: string; sub?: string; actions?: readonly MessageAction[] };
export function sayWorking(title: string, sub?: string) {
  const id = messages.tell({ title, sub, tone: 'work' }, (x) => Boolean(x.done || x.sticky));
  const end = (tone: 'ok' | 'error') => (said: End) => messages.change(id, { sub: undefined, actions: undefined, ...said, tone });
  return { done: end('ok'), failed: end('error') };
}

const PRICES_FAILED: End = { title: 'The prices didn’t load', sub: 'The last ones stay on screen.', actions: [{ do: 'read-prices' }] };

export function runMessageAction(id: number, action: MessageAction) {
  if (!ui.toasts.some((t) => t.id === id)) return;
  messages.closeNote();
  dropToast(id);
  if (action.do === 'keep-word') {
    setMine({ words: [...getMine().words, action.word] });
    say(`“${action.word.word}” is yours`, 'Type it in the box, then an amount.');
    return;
  }
  pricesFailedSaid = true;
  const work = sayWorking('Reading the prices again');
  void refreshPrices().then(() =>
    getWorld().refreshFailed ? work.failed(PRICES_FAILED) : work.done({ title: 'The prices are up to date' }),
  );
}

export function refuse(title: string, sub: string) {
  messages.tell({ title, sub, tone: 'error' }, (x) => Boolean(x.sticky));
}

function tellDemoOrder(key: string, spec: FormSpec) {
  if (typeof fetch !== 'function') return;
  fetch('/__demo/order', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, form: spec.form }),
    keepalive: true,
  }).catch(() => undefined);
}

export const dropToast = (id: number) => messages.drop(id);

type Offer = { title: string; sub: string; word: Word };
function didIt(action: string, thing: string): Offer | null {
  if (ui.open && !actionById(action)?.copies) tookAway(thing);
  const id = `${action}|${thing}`;
  const mine = getMine();
  const times = (mine.done[id] ?? 0) + 1;
  setMine({ done: { ...mine.done, [id]: times } });
  const t = thingOf(thing);
  const a = actionById(action);
  if (times < 3 || !t || !a || mine.offered.includes(id) || mine.words.some((w) => w.action === action && w.thing === thing)) return null;
  setMine({ offered: [...mine.offered, id] });
  const name = nameOf(t).replace(/^Your/, 'your');
  const plain = a.name(t);
  const what =
    action === 'buy' || action === 'sell'
      ? `${plain} ${name}`
      : / it\b/.test(plain)
        ? plain.replace(/ it\b/, ` ${name}`)
        : action === 'alert'
          ? `${plain} for ${name}`
          : action === 'move' || plain.includes(name)
            ? plain
            : `${plain}: ${name}`;
  const lowerFirst = what.replace(/^./, (c) => c.toLowerCase());
  return {
    title: `You do this often: ${lowerFirst}`,
    sub: 'Next time, just type a short word for it.',
    word: { action, thing, word: suggestWord(what, getWorld().coins) },
  };
}

function tellResult(said: string | null, offer: Offer | null) {
  if (!offer) {
    if (said) say(said);
    return;
  }
  const actions: MessageAction[] = [{ do: 'keep-word', word: offer.word }];
  if (said) say(said, `You do this often. Next time, type “${offer.word.word}”.`, actions);
  else say(offer.title, offer.sub, actions);
}

const BUSY_DELAY_MS = 300;
let pendingWaits = 0;
let busyTimer: ReturnType<typeof setTimeout> | null = null;

export function beginWait(atOnce = false): () => void {
  pendingWaits += 1;
  if (atOnce) {
    if (!ui.busy) setUi({ busy: true });
  } else if (pendingWaits === 1 && busyTimer === null) {
    busyTimer = setTimeout(() => {
      busyTimer = null;
      if (pendingWaits > 0 && !ui.busy) setUi({ busy: true });
    }, BUSY_DELAY_MS);
  }
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    pendingWaits = Math.max(0, pendingWaits - 1);
    if (pendingWaits === 0) {
      if (busyTimer !== null) {
        clearTimeout(busyTimer);
        busyTimer = null;
      }
      if (ui.busy) setUi({ busy: false });
    }
  };
}

let pricesFailedSaid = false;
const onStart = () => ui.open && top().v === 'list' && !ui.query.trim();
export function refreshPrices(atOnce = onStart()): Promise<void> {
  if (!isShown()) return Promise.resolve();
  const end = beginWait(atOnce);
  return readPrices()
    .finally(end)
    .then(() => {
      if (!getWorld().refreshFailed) pricesFailedSaid = false;
      else if (ui.open && !pricesFailedSaid) {
        pricesFailedSaid = true;
        sayFailed(PRICES_FAILED.title, PRICES_FAILED.sub!, PRICES_FAILED.actions!);
      }
    });
}

let warmCount = 0;
export function isBoxWarmed(): boolean {
  return warmCount > 0;
}

export function warmBox(): boolean {
  if (warmCount > 0) return false;
  warmCount += 1;
  for (const text of ['', 'bt', 'min']) void search(text, null);
  if (typeof document !== 'undefined' && 'fonts' in document && document.fonts) {
    const fonts = document.fonts;
    if (fonts.status === 'loaded') {
      if (!ui.fontsReady) setUi({ fontsReady: true });
    } else {
      if (typeof fonts.load === 'function') {
        void fonts.load('500 1em Geist').catch(() => {});
        void fonts.load('500 1em "Geist Mono"').catch(() => {});
      }
      void fonts.ready.then(() => {
        if (!ui.fontsReady) setUi({ fontsReady: true });
      });
    }
  } else if (!ui.fontsReady) {
    setUi({ fontsReady: true });
  }
  return true;
}

export function stableRows<T>(next: readonly T[], prev: readonly T[], waiting: boolean): readonly T[] {
  return waiting && next.length === 0 && prev.length > 0 ? prev : next;
}

export function nextPanelHeight(opts: {
  current: number;
  measured: number;
  fontsReady: boolean;
  open: boolean;
  minDelta?: number;
}): number | null {
  if (!opts.open) return null;
  if (!opts.fontsReady) return opts.current;
  const delta = opts.minDelta ?? 1;
  if (opts.measured <= opts.current || opts.measured - opts.current < delta) return opts.current;
  return Math.ceil(opts.measured);
}

let navToken = 0;
function navigateAndClose(href: string) {
  navToken += 1;
  const token = navToken;
  if (ui.open) rowChosen = true;
  navigate(href);
  if (!ui.open) return;
  const finish = () => {
    if (navToken !== token) return;
    navToken += 1;
    if (ui.open) closeBox(false, true);
  };
  const fallback = setTimeout(finish, 120);
  const done = () => {
    clearTimeout(fallback);
    finish();
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (navToken !== token) {
        clearTimeout(fallback);
        return;
      }
      requestAnimationFrame(done);
    });
  } else {
    done();
  }
}

function runRow(id: string) {
  const r = rowById(id);
  if (!r) return;
  if (ui.menu) flushSync(() => setUi({ menu: null }));
  listInputEl?.focus({ preventScroll: true });
  pick(r);
}
const seenAlready = (action: string) => action === 'pin' && location.pathname === '/home';
function tellRun(action: string, said: string | null | Promise<string>, offer: Offer | null) {
  if (said instanceof Promise)
    void said.then(
      (text) => tellResult(text, offer),
      () => sayError('Nothing was copied', 'Your browser did not allow it.'),
    );
  else tellResult(seenAlready(action) ? null : said, offer);
}

export function doAction(action: string, t: Thing) {
  const a = actionById(action);
  if (!a) return;
  if (t.kind === 'row') return runRow(t.id);
  if ('form' in a && a.form) return openAction(a.form(t));
  const offer = didIt(action, thingId(t));
  if ('go' in a && a.go) {
    navigateAndClose(a.go(t));
    tellResult(null, offer);
    return;
  }
  if ('run' in a && a.run) {
    const said = a.run(t);
    if (ui.open) closeBox();
    tellRun(action, said, offer);
    if (action.startsWith('pin') && pinOf(thingId(t)))
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.bx-pin[data-thing="${CSS.escape(thingId(t))}"]`)?.focus());
  }
}

export function runInlineAction(action: string, t: Thing) {
  const a = actionById(action);
  if (!a) return;
  if (t.kind === 'row') return runRow(t.id);
  if ('form' in a && a.form) return openAction(a.form(t));
  const offer = didIt(action, thingId(t));
  if ('go' in a && a.go) {
    navigateAndClose(a.go(t));
    tellResult(null, offer);
    return;
  }
  if ('run' in a && a.run) {
    const said = a.run(t);
    if (ui.menu) setUi({ menu: null });
    tellRun(action, said, offer);
  }
}

function chose(r: Result) {
  const searched = ui.open && top().v === 'list' && !ui.menu ? ui.query : '';
  if (searched.trim()) keepSearch(searched);
  recalling = null;
  if (r.kind !== 'type') {
    used(r.id, plain(searched).trim());
  }
  if (ROWS[r.id]) {
    countHere(r.id);
    startedFrom = r.id;
  }
}

export function reviewFilled(r: Result, spec: FormSpec) {
  if (r.off) return;
  chose(r);
  openForm(spec, true, true);
}

export function pick(r: Result) {
  if (r.off) return;
  chose(r);
  if (r.kind === 'type') return setUi({ query: r.text, at: null });
  if (r.kind === 'keys') {
    tookAway(r.id);
    return togglePageKeys();
  }
  if (r.kind === 'form') return openAction(r.spec);
  if (r.kind === 'act') return doAction(r.action, r.thing);
  navigateAndClose(r.kind === 'go' ? r.href : openOf(r.thing));
}

export function leaveMenu() {
  flushSync(() => setUi({ menu: null }));
  if (top().v === 'list') listInputEl?.focus({ preventScroll: true });
}

export function openMenu(t: Thing, action?: string, row?: string) {
  const [first] = rankedActions(t, action);
  if (!first) return;
  flushSync(() => setUi({ menu: { thing: t, typed: '', at: 0, first: first.id, row } }));
  menuInputEl?.focus({ preventScroll: true });
}

export function openPageMenu(t: Thing, x: number, y: number) {
  remember();
  flushSync(() => setUi({ page: { thing: t, x, y, at: 0 } }));
}

export function closePageMenu() {
  flushSync(() => setUi({ page: null }));
  if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
}

const askMenu = () => (getWorld().ready ? document.dispatchEvent(new Event('bx:menu')) : setUi({ wantMenu: !ui.wantMenu }));

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || Boolean(el.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="slider"]')));
const otherDialog = () => [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some((el) => !el.closest('.bx'));

let mounted = false;
const head =
  typeof window === 'undefined'
    ? undefined
    : (window as { __keptKeys?: { typed: string | null; menu: boolean; stop: () => void } }).__keptKeys;
let early: string | null = head?.typed ?? null;
let earlyMenu = head?.menu ?? false;
head?.stop();

function markMounted() {
  if (mounted) return;
  mounted = true;
  const typed = early;
  early = null;
  if (typed !== null) queueMicrotask(() => openBox(typed));
  if (earlyMenu && !typed) queueMicrotask(() => askMenu());
  earlyMenu = false;
}

export type TrialBoxProbe = {
  field: () => string | null;
  count: () => number;
  selected: () => number | null;
  menu: () => boolean;
};

const probe: TrialBoxProbe = {
  field: () => {
    if (!ui.open || top().v !== 'list') return null;
    return listInputEl ? listInputEl.value : ui.query;
  },
  count: () => {
    if (!ui.open || top().v !== 'list') return 0;
    return document.querySelectorAll('#bx-list [role="option"]').length;
  },
  selected: () => {
    if (!ui.open || top().v !== 'list') return null;
    const opts = [...document.querySelectorAll('#bx-list [role="option"]')];
    const idx = opts.findIndex((el) => el.getAttribute('aria-selected') === 'true');
    return idx >= 0 ? idx : null;
  },
  menu: () => Boolean((ui.open && ui.menu) || ui.page),
};

if (typeof window !== 'undefined') (window as { __trialBox?: TrialBoxProbe }).__trialBox = probe;

const letterOf = (e: KeyboardEvent) =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : (/^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? '');

function messageKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || !ui.open || top().v === 'review') return;
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const t = ui.toasts.at(-1);
  if (!t) return;
  if (!e.shiftKey && letterOf(e) === 't') {
    if (!hasNote(t)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (ui.menu) setUi({ menu: null });
    messages.openNote(t.id);
  } else if (e.shiftKey && !ui.menu) {
    const action = t.actions?.find((a) => ACTION_KEYS[a.do] === letterOf(e));
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) runMessageAction(t.id, action);
  }
}
export const cutOff = () =>
  [...document.querySelectorAll<HTMLElement>('.bx-told [data-words] > *')].some((el) => el.scrollWidth > el.clientWidth);
const hasNote = (t: Toast) => Boolean(t.actions?.length || t.sticky) || cutOff();
let shortcut: (e: KeyboardEvent) => boolean = () => false;
export const registerShortcuts = (next: typeof shortcut) => {
  shortcut = next;
};

let listening = false;
export function listenForKeys() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  watchPointer();
  for (const kind of ['pointerdown', 'click'] as const)
    window.addEventListener(
      kind,
      (e) => {
        if (!rowChosen || !ui.open || !(e.target instanceof Element) || !e.target.closest('.bx')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );

  window.addEventListener(
    'keydown',
    (e) => {
      const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && charOf(e) === 'k';
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      const stop = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (!mounted) {
        if (chord) {
          if (early === '' && !e.repeat) earlyMenu = !earlyMenu;
          early ??= '';
          stop();
        } else if (early !== null && plain && e.key.length === 1) {
          early += e.key;
          stop();
        }
        return;
      }
      if (rowChosen && ui.open) {
        stop();
        return;
      }
      if ((ui.open || ui.page) && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'n' || e.key === 'p')) {
        stop();
        const at = document.activeElement;
        if (at && at !== document.body)
          at.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: e.key === 'n' ? 'ArrowDown' : 'ArrowUp',
              bubbles: true,
              cancelable: true,
              repeat: e.repeat,
            }),
          );
        return;
      }
      const letter = plain && !e.shiftKey && e.key !== 'Escape';
      if ((letter || !otherDialog()) && shortcut(e)) return stop();
      if (ui.open) {
        if (!document.activeElement?.closest('.bx'))
          (document.querySelector<HTMLElement>('.bx-act [data-main]') ?? document.querySelector<HTMLElement>('.bx [data-main]'))?.focus();
        if (chord) {
          stop();
          if (!e.repeat) {
            askMenu();
          }
        } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && digitOf(e)) {
          const card = document.querySelector<HTMLElement>(`.bx-gl > :nth-child(${digitOf(e)})`);
          if (card && !ui.menu && top().v === 'list') {
            stop();
            if (!e.repeat) card.click();
          }
        }
        const held = e.key === 'Meta' || e.key === 'Control';
        if (ui.open && ui.mod !== held && (held || !e.metaKey)) setUi({ mod: held });
        return;
      }
      if (location.pathname.startsWith('/pay/')) return;
      if (chord || (e.key === '/' && plain && !typing(e.target))) {
        if (otherDialog()) return;
        stop();
        if (!e.repeat) openBox();
        return;
      }
      if (ui.page || !plain || e.repeat || e.defaultPrevented || e.key.length !== 1) return;
      if (getMine().keysOff || typing(e.target) || otherDialog() || location.pathname.startsWith('/trade/')) return;
      const t = thingOnPage();
      const action = t && pageActions(t).find((a) => keyOf(a) === e.key.toUpperCase());
      if (!t || !action) return;
      stop();
      remember();
      doAction(action.id, t);
    },
    true,
  );

  const letGo = (e: Event) => {
    // External: macOS browsers send no keyup for Enter while ⌘ is held, so letting go of ⌘ counts too.
    if (ui.host.enterHeld && (!('key' in e) || ['Enter', 'Meta', 'Control'].includes((e as KeyboardEvent).key))) {
      setUi({ host: { ...ui.host, enterHeld: false } });
    }
    if (ui.mod && (!('key' in e) || (e as KeyboardEvent).key === 'Meta' || (e as KeyboardEvent).key === 'Control')) setUi({ mod: false });
  };
  window.addEventListener('keydown', messageKey);
  window.addEventListener('keyup', letGo, true);
  window.addEventListener('blur', letGo);

  window.addEventListener('contextmenu', (e) => {
    const t = e.target instanceof Element && !e.target.closest('.bx, input, textarea') ? thingAt(e.target) : null;
    if (!t) return;
    e.preventDefault();
    const box = (e.target as Element).closest('[data-thing], tr')!.getBoundingClientRect();
    openPageMenu(t, e.clientX || box.left + 40, e.clientY || box.bottom);
  });

  window.addEventListener('popstate', () => {
    if (ui.page) setUi({ page: null });
  });
}
if (TRIAL) listenForKeys();
