/** The pieces a page with a form or a list of facts is made of: a head, a row, a field, a button, and what its steps stand on. No first picture has one, so they come with the page that does; what every picture asks is in `kit.tsx`. */
import { memo, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { cmp, isDec, toPixel } from '../../base/dec.ts';
import { farTold } from '../../base/distance.ts';
import { rateOf } from '../../base/aside.ts';
import { freeAt, freeIn, modeIn } from '../../base/free-in.ts';
import { coinsWithStops, heldIn, positionsWithExits, type Held } from '../../base/held.ts';
import { useLive } from '../../base/use-live.ts';
import type { Account, Owned, Dec, Draft, Holding, Known, Market, MarketId, Plug, Position, Problem, Setting } from '../../plug.ts';
import type { Gap } from '../../plug/money.ts';
import type { Asset } from '../../plug/markets.ts';
import { unsureIn, withoutDoubt } from '../../base/command/field-number.ts';
import { plainly, useNumber } from './number.ts';
import { known, type Page } from './trail.ts';
import { pressedEnter, useMeant } from './meant.ts';
import { ENTER } from '../../base/keys.ts';
import { many, tone, pct, whole } from './figure.ts';
import {
  type Col,
  ColIs,
  usePlug,
  NEVER,
  useKnown,
  type SaleBalance,
  useMarket,
  quoteOf,
  useOpen,
  Sign,
  type Step,
  HouseIs,
} from './kit.tsx';

/** Pages that do something. Walking over a line never opens one; going there puts the keys in its first field. */
export const ACTS: ReadonlySet<string> = new Set([
  'people',
  'swap',
  'trade',
  'exit',
  'margin',
  'alert',
  'send',
  'shift',
  'sure',
  'suremoney',
  'suresell',
  'surewallet',
  'order',
]);
export const useCol = (): Col => useContext(ColIs);
/**
 * What a new trade in this market may use, at the leverage it is about to set. Only where one of the two decides that is the setting there asked for.
 * Undefined: still being read.
 */
export function useFreeIn(
  account: Account | null,
  market: Market | null | undefined,
  open: Pick<Setting, 'marginMode'> | null | undefined,
  leverage: Dec,
  side: Position['side'],
  chosen?: Setting['marginMode'] | null,
): Dec | null | undefined {
  const plug = usePlug(),
    sure = modeIn(market, open?.marginMode, chosen),
    orders = useLive(plug.orders),
    // An open trade keeps the leverage it has.
    waits = !open && !!market && (known(orders) ?? []).some((one) => one.market === market.id),
    asked = market && ((account?.freeIsolated !== undefined && !sure) || waits) ? plug.setting?.(market.id) : undefined,
    set = useLive<Setting>(asked ?? NEVER);
  if (!account || !market || (asked && set.is === 'loading') || (!open && orders.is === 'loading')) return undefined;
  const now = known(set),
    free = freeIn(account, market.id, sure ?? now?.marginMode ?? null, side);
  if (open || (!waits && known(orders))) return free;
  return freeAt(free, market.id, {
    orders: known(orders),
    set: now?.leverage ?? null,
    picked: leverage,
    side,
    adds: plug.mode === 'practice',
    rate: rateOf(account, { market: market.id }),
  });
}
/** Whether something of theirs still lies in Spending. New dollars lie in their own wallet, a card's too once they have come over. Null: nobody knows yet. */
export function useKeepsSpending(): boolean | null {
  return useKnown(usePlug().money?.places)?.some((one) => one.where === 'spending') ?? null;
}
/** Only a fresh trading balance can say how much there is to sell. A wallet or an incoming transfer cannot fill that gap. */
export function useSaleBalance(plug: Plug, asset: string | undefined): SaleBalance {
  const holdings = useLive(plug.holdings),
    source = plug.money?.gaps,
    gaps = useLive<readonly Gap[]>(source ?? NEVER);
  return saleBalance(holdings, source && gaps, asset);
}
export function saleBalance(
  holdings: Known<readonly Holding[]>,
  gaps: Known<readonly Gap[]> | undefined,
  asset: string | undefined,
): SaleBalance {
  const unread = (words: string): SaleBalance => ({ free: null, all: null, words });
  if (!asset || holdings.is === 'loading' || gaps?.is === 'loading') return unread('Reading your balance');
  if (holdings.is === 'old' || gaps?.is === 'old') return unread('Waiting for a fresh balance');
  if (holdings.is !== 'known' || (gaps && (gaps.is !== 'known' || gaps.value.some((g) => g.id === 'trading'))))
    return unread('Balance unavailable');
  const mine = holdings.value.find((h) => h.asset === asset && h.where === 'trading' && !h.aside && !h.onItsWay),
    amount = mine?.amount ?? '0',
    free = mine ? (mine.free ?? null) : '0';
  if (free === null || cmp(free, amount) === 0) return { free, all: amount, words: `You have ${many(amount)} ${asset}` };
  return { free, all: amount, words: `You have ${many(amount)} ${asset}, ${many(free)} free to sell` };
}
/** What stands in this market and a stop or a target can end: a trade, or a coin that is owned. */
export function useHeld(market: MarketId): Held | null {
  const plug = usePlug();
  return heldIn(market, {
    positions: positionsWithExits(useLive(plug.positions)),
    owned: coinsWithStops(useLive<readonly Owned[]>(plug.owned ?? NEVER)),
  });
}
/** The market an order is about. One that is changed says only which order it is, and what that one is about stands with the orders that wait. */
export const draftMarket = (plug: Plug, draft: Draft): MarketId | null =>
  draft.do === 'change order'
    ? (known(plug.orders.read())?.find((o) => o.id === draft.orderId)?.market ?? null)
    : 'market' in draft && draft.market
      ? draft.market
      : null;
/** The same for a page that stays while the order is replaced: then the old one is gone, and its prices are still those of its market. */
export function useDraftMarket(draft: Draft): MarketId | null {
  const plug = usePlug(),
    [was, keep] = useState<MarketId | null>(null);
  useKnown(draft.do === 'change order' ? plug.orders : undefined);
  const now = draftMarket(plug, draft);
  if (now && now !== was) keep(now);
  return now ?? was;
}
export const useAsset = (id: string): Asset | null => useKnown(usePlug().daily?.asset(id));
/** The same with its direction, which no side and no kind of exit tells for certain: "6.1% below now". */
export const Off = memo(function Off({ id, to }: { id: MarketId; to: Dec }): JSX.Element {
  const m = useMarket(id),
    said = quoteOf(id, false, (q) => {
      const far = farTold(q.mark, to, m?.priceStep(to) ?? '0.01'),
        way = cmp(to, q.mark);
      return far && (way ? `${far} ${way < 0 ? 'below' : 'above'} now` : 'at the price now');
    });
  return <span data-open>{said ?? '–'}</span>;
});
/** What a price did since another moment. */
export const Since = memo(function Since({ id, from }: { id: MarketId; from: Dec }): JSX.Element {
  const c = quoteOf(id, false, (q) => (Number(from) ? Math.round((toPixel(q.mark) / Number(from) - 1) * 1e4) / 1e4 : null));
  return <span className={c ? (c > 0 ? 'up' : 'down') : ''}>{c === null || c === undefined ? '–' : pct(String(c))}</span>;
});

interface RowProps {
  id: string;
  to?: Page | null;
  press?: () => void;
  face?: ReactNode;
  name: ReactNode;
  more?: ReactNode;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  tall?: boolean;
  warn?: boolean;
  off?: boolean;
  title?: string;
}
/** One line. Its three figures stand under the figures of every other line of the column. With `to` it opens beside; with `press` it does something. */
export function Row({ id, to, press, face, name, more, a, b, c, warn, off, title }: RowProps): JSX.Element {
  const col = useCol(),
    open = useOpen(),
    on = !!to && col.pick === id;
  const inside = (
    <>
      {face}
      <span className="name">
        {name}
        {more ? <small>{more}</small> : null}
      </span>
      {a !== undefined ? <span className="n a">{a}</span> : null}
      {b !== undefined ? <span className="n b">{b}</span> : null}
      {c !== undefined ? <span className="n c">{c}</span> : null}
    </>
  );
  const cls = `row${on ? ' on' : ''}${warn ? ' warn' : ''}${face ? '' : ' bare'}`;
  if (!to && !press)
    return (
      <div className={cls} title={title}>
        {inside}
      </div>
    );
  return (
    <button
      type="button"
      className={cls}
      data-row={to ? 'to' : 'press'}
      data-act={to && ACTS.has(to.k) ? '' : undefined}
      data-id={id}
      aria-current={on || undefined}
      disabled={off}
      title={title}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        if (to) open(id, to, ACTS.has(to.k));
        else press?.();
      }}
    >
      {inside}
    </button>
  );
}
/** A name and what it is, for facts that open nothing. */
export const Fact = ({
  name,
  children,
  a,
  b,
  c,
  title,
  open,
}: {
  name: ReactNode;
  children?: ReactNode;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  title?: string;
  /** It is the market's and nobody's own, so it can be read while amounts are hidden. */
  open?: boolean;
}): JSX.Element => (
  <div className="row bare fact" title={title} data-open={open || undefined}>
    <span className="name">{name}</span>
    {children !== undefined ? <span className="n wide">{children}</span> : null}
    {a !== undefined ? <span className="n a">{a}</span> : null}
    {b !== undefined ? <span className="n b">{b}</span> : null}
    {c !== undefined ? <span className="n c">{c}</span> : null}
  </div>
);
/** What a group of lines is, and what their figures are. */
export function Part({
  name,
  id,
  to,
  a,
  b,
  c,
  tone: t,
  whole,
}: {
  name: ReactNode;
  id?: string;
  to?: Page;
  a?: ReactNode;
  b?: ReactNode;
  c?: ReactNode;
  tone?: 'warn' | 'good';
  /** Its name is a sentence: it goes on in a second line and is never cut. */ whole?: boolean;
}): JSX.Element {
  const col = useCol(),
    open = useOpen(),
    on = !!id && col.pick === id;
  const inside = (
    <>
      <span className={`name ${t ?? ''}`}>
        {name}
        {to ? <Sign of="go" /> : null}
      </span>
      {a !== undefined ? <span className="n a">{a}</span> : null}
      {b !== undefined ? <span className="n b">{b}</span> : null}
      {c !== undefined ? <span className="n c">{c}</span> : null}
    </>
  );
  return to && id ? (
    <button
      type="button"
      className={`part${on ? ' on' : ''}`}
      data-row="to"
      data-id={id}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        open(id, to);
      }}
    >
      {inside}
    </button>
  ) : (
    <div className={`part${whole ? ' whole' : ''}`}>{inside}</div>
  );
}
export function Head({
  face,
  name,
  sub,
  figure,
  more,
  press,
  on,
}: {
  face?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  figure?: ReactNode;
  more?: ReactNode;
  press?: () => void;
  on?: boolean;
}): JSX.Element {
  return (
    <header
      {...(press
        ? {
            role: 'button',
            tabIndex: -1,
            'data-row': 'press',
            className: `press${on ? ' on' : ''}`,
            onClick: press,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                if (!e.repeat) press();
              }
            },
          }
        : {})}
    >
      {face}
      <div className="title">
        <h2>{name}</h2>
        <p>{sub}</p>
      </div>
      <div className="figure">
        <b>{figure}</b>
        <p>{more}</p>
      </div>
    </header>
  );
}
export const Words = ({ children, warn }: { children: ReactNode; warn?: boolean }): JSX.Element => (
  <p className={`words${warn ? ' warn' : ''}`}>{children}</p>
);
export function Tabs<T extends string>({
  of,
  on,
  set,
  children,
}: {
  of: readonly (readonly [T, string])[];
  on: T;
  set(v: T): void;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div className="tabs" role="tablist">
      {of.map(([k, w]) => (
        <button key={k} type="button" role="tab" tabIndex={-1} aria-selected={k === on} onClick={() => set(k)}>
          {w}
        </button>
      ))}
      {children ? <span>{children}</span> : null}
    </div>
  );
}
/** Where a person types an amount or a price. Every key is answered below at once. */
export function Field({
  label,
  value,
  set,
  unit,
  onUnit,
  wrong,
  main,
  placeholder,
  go,
  wide,
  near,
}: {
  label: string;
  value: string;
  set(v: string): void;
  unit?: ReactNode;
  onUnit?: (() => void) | undefined;
  wrong?: string | null;
  main?: boolean;
  placeholder?: string;
  go?: () => void;
  wide?: boolean;
  /** It is a price, and this is the one of now. */ near?: string | null | undefined;
}): JSX.Element {
  const n = useNumber(value, set, { words: true, counts: near === undefined ? undefined : { near } });
  return (
    <label className={`field${wrong ? ' wrong' : ''}${wide ? ' long' : ''}`}>
      <span>{label}</span>
      <input
        value={wide ? value : n.value}
        data-main={main || undefined}
        data-field=""
        inputMode={wide ? 'text' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-invalid={!!wrong}
        onFocus={(e) => e.target.select()}
        onChange={(e) => (wide ? set(e.target.value) : n.onChange(e))}
        onBlur={n.left}
        onKeyDown={(e) => {
          if (go && pressedEnter(e)) go();
        }}
      />
      {onUnit ? (
        <button
          type="button"
          tabIndex={-1}
          className="unit"
          onClick={(e) => {
            e.preventDefault();
            onUnit();
          }}
        >
          {unit}
        </button>
      ) : unit ? (
        <em>{unit}</em>
      ) : null}
    </label>
  );
}
/** `near`: these are distances from a price that moves, so the chosen one stays marked while it does. */
export const Chips = ({
  of,
  set,
  on,
  near,
}: {
  near?: boolean;
  of: readonly (readonly [string, string])[];
  set(v: string): void;
  on?: string;
}): JSX.Element => (
  <div className="chips">
    {of.map(([w, v]) => (
      <button
        key={w}
        type="button"
        tabIndex={-1}
        data-chip=""
        aria-pressed={v === on || (!!near && Math.abs(Number(v) / Number(on) - 1) < 0.004)}
        onClick={() => set(v)}
      >
        {w}
      </button>
    ))}
  </div>
);
export const stepOf = (p: Problem | undefined): Step | undefined => (p?.weight === 'stops' ? p.next : undefined);
/** The same, and for whoever isn't signed in it is the sign-in, where this house has a door. */
export function useStepOf(p: Problem | undefined): Step | undefined {
  const door = useDoor();
  return door && p?.weight === 'stops' && p.field === 'account' ? door : stepOf(p);
}
/** The way to the sign-in, for whoever isn't signed in: what is kept with an account can't be set without one. `anew`: to the page that makes an account. */
export function useDoor(anew = false): Step | undefined {
  const { leave, plug } = useContext(HouseIs),
    visitor = useKnown(plug.who)?.as === 'visitor';
  if (!visitor || !leave) return undefined;
  return anew
    ? { words: 'Create an account', start: async () => void leave({ room: 'door', part: 'new' }) }
    : { words: 'Sign in', start: async () => void leave({ room: 'door' }) };
}
/** What is missing before anything can leave; `wallet`: only when the wallet itself isn't open, which is all that a move of money needs. */
export function useStep(wallet?: 'wallet'): Step | undefined {
  const next = useKnown(usePlug().who)?.next;
  return next && (!wallet || next.wallet) ? next : undefined;
}
export function Go({
  children,
  press,
  off,
  kind = '',
  hint = ENTER,
  step,
}: {
  children: ReactNode;
  press(): void;
  off?: boolean;
  kind?: string;
  hint?: string;
  step?: Step | undefined;
}): JSX.Element {
  const go = useMeant(step?.words ?? '', !step && !!off, () => (step ? void step.start() : press()));
  return (
    <div className="gobox">
      <button key={step?.words} type="button" className={`go ${kind}`} data-go="" {...go}>
        {step ? step.words : children}
        <kbd>{hint}</kbd>
      </button>
    </div>
  );
}
export const good = (t: string): Dec | null => (isDec(t) && cmp(t.trim(), '0') > 0 ? t.trim() : null);
/** A price or an amount as it was typed, with or without a dollar sign. Undefined: nothing was typed. Null: something was, and it can't be read, so nothing may be put in its place. */
export function typedNumber(t: string): Dec | null | undefined {
  const all = t.trim(),
    x = all.replace(/^\$\s*/, '');
  return !all ? undefined : good(plainly(x));
}
/** "0.01 btc" and "$500" say themselves what they count: `in` is null when only a number was typed. An amount in anything else can't be read here, so it isn't one. */
export function amountSaid(t: string, symbol: string | undefined): { n: Dec | null; in: 'dollars' | 'coins' | null } {
  const m = /^\s*(\$)?\s*([\d.,]*)\s*(\$|usdc|usd|dollars?|[a-z]+)?\s*$/i.exec(withoutDoubt(t)),
    word = m?.[3]?.toLowerCase(),
    // While it waits for an answer it is no amount, and what was typed beside it still says what it counts.
    n = unsureIn(t) ? null : (typedNumber(m?.[2] ?? '') ?? null),
    coins = !!word && word === symbol?.toLowerCase();
  if (word && !coins && !/^(\$|usdc?|dollars?)$/.test(word)) return { n: null, in: null };
  return { n, in: m?.[1] || (word && !coins) ? 'dollars' : coins ? 'coins' : null };
}
/** What is left of a column below its last line, in lines. Whoever stands there gets the number, and is not drawn when it is too small. */
export function Rest({ least = 4, children }: { least?: number; children: (rows: number) => ReactNode }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null),
    [rows, set] = useState(0);
  useEffect(() => {
    const el = ref.current,
      box = el?.parentElement;
    if (!el || !box) return;
    const look = (): void =>
      set(
        Math.max(
          0,
          Math.floor((box.clientHeight - (el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop)) / 25),
        ),
      );
    // What it draws itself changes nothing above it. If it measured again for that, a line that no longer fits by a hair would come and go without
    // end, and right after a press the browser never got out of it: the whole page stood still.
    const lines = new MutationObserver((changes) => {
        if (changes.some((x) => !el.contains(x.target))) look();
      }),
      size = new ResizeObserver(look);
    lines.observe(box, { childList: true, subtree: true });
    size.observe(box);
    look();
    return () => {
      lines.disconnect();
      size.disconnect();
    };
  }, []);
  return (
    // The space above its first line belongs inside it, or the spot that is measured moves as soon as the line stands.
    <div ref={ref} style={{ display: 'flow-root' }}>
      {rows >= least ? children(rows) : null}
    </div>
  );
}
