/**
 * The hand of the money room: move, send, add, and the review that follows. It stands beside the picture all the time, and what is typed here is
 * poured there at once. What may be typed, what it costs and what a review asks for comes from the engine, as in every other form.
 */
import { SplitIt, splitOf } from '../rooms/split-it.tsx';
import { TestMoney } from '../rooms/test-money.tsx';
import { WhichNumber } from '../columns/which-number.tsx';
import { noBetter } from '../../base/cents.ts';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { canGo } from '../../base/can-go.ts';
import { carried } from '../../base/carried.ts';
import { did, type Did } from '../../base/command/did.ts';
import { add, cmp, div, isDec, isZero, min, mul, plain as plainDec, toPixel, toStep } from '../../base/dec.ts';
import { useFrozen } from '../../base/frozen.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug } from '../../plug.ts';
import type { Gap, Money, Move, MoneyDraft, MoneyPreview, MoneyReviewed, Place, Where, Way } from '../../plug/money.ts';
import { Between } from '../columns/below.tsx';
import { waysOf } from '../columns/can.ts';
import {
  PASTE,
  isOut,
  isUnread,
  looksUpNames,
  outToAddress,
  payFrom,
  payers,
  placesOf,
  sendUnread,
  shutOut,
  staysHome,
} from '../columns/can-pay.ts';
import { Face, Sign, day, hour, plain, useKnown, useMarket, useOpen, usePlug, when, type Step, useSomeRead } from '../columns/kit.tsx';
import { good, useStep } from '../columns/pieces.tsx';
import { cash, many, priced } from '../columns/figure.ts';
import { Called, nameAt, personAt } from '../columns/called.tsx';
import { amountIs, useAsked, useFirst, waitsFor } from '../columns/money-asked.ts';
import { exact, gets } from '../columns/cents.ts';
import { useMust } from '../columns/must.ts';
import { useNumber } from '../columns/number.ts';
import { Why } from '../columns/state.tsx';
import { useMove } from '../columns/state-move.tsx';
import { NO_WAY_IN } from '../columns/money.tsx';
import { BEGIN, useBegin } from '../you/begin-way.ts';
import { Anew, useReview } from '../columns/sure.tsx';
import { afterFee, dueWords, endWords, feeAhead, moveAmounts, outcomeOf, short, sumIn } from '../columns/outcome.ts';
import { keyOf, known, paysOf, type Page, type Paying } from '../columns/trail.ts';
import { askedOf, type PayAsked } from '../pay/form.ts';
import { handleIn, putAs } from '../pay/elsewhere.ts';
import { usePay, useTellsRoom } from '../pay/here.ts';
import { GlassPay } from '../pay/glass.tsx';
import { secs } from './cost-rows.ts';
import { Hold } from './hold.tsx';
import { Dot, Lens } from './parts.tsx';
import { leftOf } from './sums.tsx';
import { sign } from './signs.ts';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';
import { entered, useGoing } from './stage-parts.tsx';
import { useOn, useStill } from '../columns/kept.ts';
import { nowhere } from '../columns/later.tsx';
import { pressedEnter, useMeant } from '../columns/meant.ts';
import {
  feeSays,
  lasts,
  moveSays,
  NOT_NOW,
  proofSays,
  reviewSays,
  riskSays,
  stepSays,
  useBroughtBy,
  useBroughtIn,
} from '../pay/brought.ts';
import { useSpeech } from '../../speech/speech.ts';
import { ENTER } from '../../base/keys.ts';
import { useRaise } from '../pay/limit-words.ts';

export const NAME: Record<Where, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  savings: 'Savings',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Wallet for orders',
};
export const SIGN: Record<Where, string> = {
  trading: 'chart',
  wallet: 'wallet',
  spending: 'card',
  savings: 'grows',
  protected: 'shield',
  ideas: 'find',
  orders: 'clock',
};
const AT: Record<Where, string> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};
export type Mode = 'move' | 'send' | 'add';
export interface Till {
  mode: Mode;
  from: Where;
  to: Where;
  text: string;
  asset: string;
  who: { address: string; name: string | null } | null;
  note: string;
  pay: Where;
  /** Paying people: what its form was opened with, and what it would take out of the wallet, for the picture beside it. */
  asked?: PayAsked | null;
  paying?: Dec | null;
  /** To an address, where people can also be paid by name. */
  outside?: boolean;
  /** It is a withdrawal that goes straight to an address. */
  out?: boolean;
}
const START: Till = { mode: 'move', from: 'wallet', to: 'trading', text: '', asset: 'USDC', who: null, note: '', pay: 'wallet' };
/** Whether the form that stands there is the one for people. */
export const paysPeople = (plug: Plug, t: Till): boolean => t.mode === 'send' && !t.outside && known(plug.pay?.here.read()) === true;
export type Set = (x: Partial<Till>) => void;

const usd = (asset: string): boolean => asset === 'USDC';
export const sumOf = (asset: string, x: Dec | null | undefined): string =>
  x === null || x === undefined ? '–' : usd(asset) ? cash(x) : `${many(x, 8)} ${asset}`;

/** Is there nothing in their wallet? No answer while it, or a network or a coin in it, isn't read: that is no empty wallet. */
export function isEmpty(places: readonly Place[] | null, gaps: readonly Gap[] | null): boolean | null {
  const wallet = places?.find((p) => p.where === 'wallet');
  return wallet?.read === 'known' && gaps && !gaps.some((g) => g.where === 'wallet' && g.amount === null) ? isZero(wallet.value) : null;
}
/** A payment begins at the wallet, and one that came from a withdrawal at trading. */
const leaves = (from: Where = 'wallet'): Partial<Till> => ({ pay: from, out: from === 'trading' });
/**
 * What stands in the form. A page that was opened from anywhere (a route, a person, the line at the top) fills it in.
 * Nothing can be moved out of an empty wallet, so the form then begins with bringing money in, but never under the hand of somebody who began already.
 */
export function useTill(page: Page | undefined, empty: boolean | null = null): [t: Till, set: Set, fresh: boolean] {
  const [t, put] = useState(START),
    was = useRef<Page | undefined>(undefined),
    begun = useRef(false),
    set = useMemo<Set>(() => (x) => put((o) => ({ ...o, ...x })), []);
  useOn([page], () => {
    if (page === was.current) return;
    const before = was.current;
    was.current = page;
    if (page?.k === 'move' && before?.k === 'suremoney') set({ text: '', note: '' }); // it went out: the form is empty again
    if (page?.k === 'shift')
      put((o) => ({
        ...o,
        ...leaves(),
        mode: 'move',
        from: page.from,
        to: page.to,
        text: page.amount ?? (o.mode === 'move' ? o.text : ''),
      }));
    if (page?.k === 'add') set({ mode: 'add', ...leaves() });
    if (page?.k === 'people')
      set({ mode: 'send', outside: true, ...leaves(page.from), asset: page.asset ?? 'USDC', who: null, text: page.amount ?? '' });
    if (page?.k === 'pay') set({ ...leaves(), mode: 'send', outside: false, asked: page, paying: null, text: '' });
    // Back from a move to the review of a payment: under it stands its form again, for whoever wants to change it.
    if (page?.k === 'surepay' && page.draft.do !== 'answer' && paysOf(before))
      set({ ...leaves(), mode: 'send', outside: false, asked: askedOf(page.draft), paying: null, text: '' });
    // It was sent. The next payment is another one, also to the same person.
    if (page?.k === 'paid' && before?.k === 'surepay' && before.draft.do !== 'answer') set({ asked: null, paying: null });
    if (page?.k === 'send')
      set({
        mode: 'send',
        outside: true,
        ...leaves(page.from),
        who: { address: page.to, name: page.name },
        asset: page.asset ?? 'USDC',
        text: page.amount ?? '',
        note: page.note ?? '',
      });
    // The other form takes the place of this one only now, so the hand comes to rest after that.
    if (page?.k === 'send' || page?.k === 'shift') toAmount();
    if (page?.k === 'people') toFirst();
  });
  useOn([page, t, empty], () => {
    if (page || t !== START) begun.current = true;
    if (begun.current || empty === null) return;
    begun.current = true;
    if (empty) set({ mode: 'add', from: 'trading', to: 'wallet' });
  });
  // Nobody chose anything yet, so which form comes first is still open until the wallet is read.
  return [t, set, !page && t === START && !begun.current];
}
/** Where it leaves. A withdrawal leaves the place that stands there, and is refused where that one can't pay: never another one by itself. */
const fromOf = (plug: Plug, t: Till): Where => (t.out ? t.pay : payFrom(plug, t.asset, t.pay));
/** What the form says, as the engine takes it. */
export function draftOf(plug: Plug, t: Till): MoneyDraft | null {
  const n = good(t.text);
  if (!n || t.mode === 'add' || paysPeople(plug, t)) return null;
  if (t.mode === 'move') return { do: 'move', asset: 'USDC', amount: n, from: t.from, to: t.to };
  return t.who
    ? {
        do: 'send',
        asset: t.asset,
        amount: n,
        from: fromOf(plug, t),
        to: t.who.address,
        ...(t.note.trim() ? { note: t.note.trim() } : {}),
      }
    : null;
}

/** What was typed to its last digit. All there is changes with every price, so that one stands in cents until it is sent. */
const typedIn = (d: MoneyDraft, x: Dec | null | undefined): string => (x && d.amount !== 'all' ? sumIn(d.asset, x) : sumOf(d.asset, x));
/** The picture's part of it: what leaves where, and where it lands, as the review will write it. */
export interface Plan {
  from: Where | 'outside';
  to: Where | 'somebody' | null;
  asset: string;
  leaves: string | null;
  lands: string | null;
}
export function planOf(plug: Plug, t: Till, d: MoneyDraft | null): Plan {
  if (t.mode === 'add' && !d) return { from: 'outside', to: 'wallet', asset: 'USDC', leaves: null, lands: null };
  if (!d && paysPeople(plug, t)) {
    const x = t.paying ? sumIn('USDC', t.paying) : null;
    return { from: 'wallet', to: x ? 'somebody' : null, asset: 'USDC', leaves: x, lands: x };
  }
  const v = d ? plug.money!.preview(d) : null,
    bad = v?.problems.some((p) => p.weight === 'stops'),
    ok = v && !bad;
  if (d)
    return {
      from: d.from,
      to: d.do === 'send' ? 'somebody' : d.to,
      asset: d.asset,
      leaves: ok && v.amount ? typedIn(d, v.amount) : null,
      lands: ok && v.arrives ? typedIn(d, v.arrives) : null,
    };
  return t.mode === 'send'
    ? { from: fromOf(plug, t), to: t.who ? 'somebody' : null, asset: t.asset, leaves: null, lands: null }
    : { from: t.from, to: t.to, asset: 'USDC', leaves: null, lands: null };
}

const Fact = ({ name, children, title }: { name: ReactNode; children: ReactNode; title?: string }): JSX.Element => (
  <div className="m-fact" title={title}>
    <span>{name}</span>
    <b>{children}</b>
  </div>
);
/** Dollars where it leaves and where it lands. Trading moves with every price, so only the review says where that one stands. */
function Lands({
  d,
  v,
  sure,
  still = false,
}: {
  d: { asset: string; from: Where; to: Where | null };
  v: MoneyPreview | null;
  sure?: boolean;
  /** It is on its way: what lies there now has it inside already, and it would be counted twice. */ still?: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    { lang, say, money } = useSpeech(),
    all = useStill(useKnown(plug.holdings), still);
  if (!all) return null;
  const line = (where: Where, side: 'from' | 'to'): JSX.Element | null => {
    if (where === 'trading') {
      const e = sure ? v?.[side] : null;
      return e ? (
        <Fact key={side} name={say('Your trading account')}>
          <i>{money(cash(e.before))}</i> {money(cash(e.after))}
        </Fact>
      ) : null;
    }
    const lies = all.filter((h) => h.asset === d.asset && h.where === where && !h.onItsWay),
      before = lies.reduce<Dec>((a, h) => add(a, h.amount), '0'),
      moved = side === 'from' ? v?.amount : v?.arrives,
      after = moved ? (side === 'from' ? leftOf(before, moved) : add(before, moved)) : null;
    return (
      <Fact
        key={side}
        name={
          lang === 'en'
            ? `${usd(d.asset) ? 'Dollars' : d.asset} in ${AT[where]}`
            : say(where === 'wallet' ? 'In your wallet' : 'In Spending')
        }
      >
        {!lies.length && isUnread(plug, where, d.asset) ? (
          say('Not read')
        ) : after ? (
          <>
            <i>{money(sumOf(d.asset, before))}</i> {money(sumOf(d.asset, after))}
          </>
        ) : (
          money(sumOf(d.asset, before))
        )}
      </Fact>
    );
  };
  return (
    <>
      {line(d.from, 'from')}
      {d.to ? line(d.to, 'to') : null}
    </>
  );
}

/** Power-of-10 slider increment (~60–600 steps across `most`), computed in exact Dec without float logs. */
const sliderStep = (most: Dec, money: boolean): Dec => {
  const floorExp = money ? -2 : -18;
  const sixth = div(most, '60', 'floor');
  let exp = floorExp;
  if (!isZero(sixth)) {
    const [whole = '0', frac = ''] = sixth.split('.');
    if (whole !== '0') exp = whole.length - 1;
    else {
      const first = frac.search(/[1-9]/);
      if (first >= 0) exp = -(first + 1);
    }
  }
  exp = Math.max(floorExp, exp);
  return exp >= 0 ? `1${'0'.repeat(exp)}` : `0.${'0'.repeat(-exp - 1)}1`;
};
/** Exact amount for a slider share in [0, 1]: snaps down to a clean power-of-10 step and never overshoots `most` or drifts in float. */
export function sliderAmount(most: Dec | null | undefined, share: number | Dec, money: boolean): string {
  if (!most || !isDec(most) || cmp(most, '0') <= 0) return '';
  const k: Dec | null =
    typeof share === 'string' ? (isDec(share) ? share : null) : Number.isFinite(share) ? Math.max(0, Math.min(1, share)).toFixed(6) : null;
  if (k === null || cmp(k, '0.004') <= 0) return '';
  const cap = money ? cents(most) : plainDec(most);
  if (cmp(cap, '0') <= 0) return '';
  if (cmp(k, '0.995') >= 0) return cap;
  const out = min(toStep(mul(most, k, 'floor'), sliderStep(most, money), 'floor'), cap);
  return cmp(out, '0') > 0 ? out : '';
}

/** How much, typed or poured: the tube under the figure is everything that may leave. */
function Amount({
  text,
  set,
  most,
  asset,
  wrong,
  go,
  onUnit,
}: {
  text: string;
  set(v: string): void;
  most: Dec | null;
  asset: string;
  wrong: boolean;
  go(): void;
  onUnit?: (() => void) | undefined;
}): JSX.Element {
  const typed = useNumber(text, set, { group: true, counts: usd(asset) ? 'dollars' : { most } }),
    current = good(text),
    ratio: Dec = current && most && isDec(most) && cmp(most, '0') > 0 ? min(div(current, most, 'half-up'), '1') : '0',
    at = toPixel(ratio),
    bar = useRef<HTMLDivElement>(null),
    drag = useRef(false),
    money = usd(asset);
  const put = (x: number): void => {
    const b = bar.current!.getBoundingClientRect();
    if (b.width > 0) set(sliderAmount(most, (x - b.x) / b.width, money));
  };
  return (
    <div className={`m-amount${wrong ? ' wrong' : ''}`}>
      <label>
        <span>Amount</span>
        <div>
          <em>{money ? '$' : ''}</em>
          <input
            data-main=""
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0"
            value={typed.value}
            aria-invalid={wrong}
            style={{ width: `${Math.max(1, typed.value.length * 0.94) + 0.5}ch` }}
            onFocus={(e) => e.target.select()}
            onChange={typed.onChange}
            onBlur={typed.left}
            onKeyDown={(e) => entered(e, go)}
          />
          {money ? null : <em>{asset}</em>}
        </div>
      </label>
      <WhichNumber value={text} pick={set} unit={money ? '$' : asset} />
      {onUnit ? (
        <button type="button" className="m-unit" onClick={onUnit}>
          {money ? 'Dollars' : asset}
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M4.500 6.500 8 10l3.500-3.500" />
          </svg>
        </button>
      ) : null}
      <div
        className="m-bar"
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label="How much of it"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at * 100)}
        onPointerDown={(e) => {
          drag.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          put(e.clientX);
        }}
        onPointerMove={(e) => {
          if (drag.current) put(e.clientX);
        }}
        onPointerUp={() => {
          drag.current = false;
        }}
        onKeyDown={(e) => {
          const s = e.key === 'ArrowRight' ? '0.02' : e.key === 'ArrowLeft' ? '-0.02' : null;
          if (s) {
            e.preventDefault();
            set(sliderAmount(most, add(ratio, s), money));
          }
        }}
      >
        <i style={{ width: `${at * 100}%` }} />
        <b style={{ left: `${at * 100}%` }} />
      </div>
    </div>
  );
}
/** Whoever chose a person or an amount goes on typing, or presses Enter: the figure is what the hand rests on. */
const toAmount = (): void => {
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.m-form .m-amount input')?.focus({ preventScroll: true }));
};
/** Nobody is chosen yet: the hand rests on who gets it, or on the amount where the people stand there to press. */
const toFirst = (): void => {
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.m-form .m-inside input')?.focus({ preventScroll: true }));
};
/** Never more than there is, and no thousandths of a cent. */
const cents = (x: Dec | null | undefined): Dec => (x ? noBetter(x) : '0');
const Chips = ({ of, on, set }: { of: readonly (readonly [string, string])[]; on: string; set(v: string): void }): JSX.Element => (
  <div className="m-chips">
    {of.map(([w, v]) => (
      <button
        key={w}
        type="button"
        tabIndex={-1}
        aria-pressed={v === on}
        onClick={() => {
          set(v);
          toAmount();
        }}
      >
        {w}
      </button>
    ))}
  </div>
);
const Trouble = ({ children }: { children: ReactNode }): JSX.Element => (
  <p className="m-warn">{typeof children === 'string' ? plain(children) : children}</p>
);
/** What the open trades keep, where nothing is lost for them. */
const Keeps = ({ v }: { v: MoneyPreview | null | undefined }): JSX.Element | null =>
  v?.keeps ? <p className="m-keeps">{v.keeps}</p> : null;
function Bright({
  off,
  press,
  children,
  step,
  does,
}: {
  off?: boolean;
  press(): void;
  children: ReactNode;
  step?: Step | undefined;
  /** What a press does, where that is another thing than before. An amount in the words isn't part of it. */ does?: string | undefined;
}): JSX.Element {
  const go = useMeant(step?.words ?? does ?? '', !step && !!off, () => (step ? void step.start() : press()));
  return (
    <button key={step?.words ?? does} type="button" className="m-go" {...go}>
      {step ? step.words : children}
      <kbd>{ENTER}</kbd>
    </button>
  );
}

export function Form({
  t,
  set,
  unsure,
  pays = null,
}: {
  t: Till;
  set: Set;
  unsure?: boolean;
  /** The payment this money is brought over for. */ pays?: Paying | null;
}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    pay = usePay();
  useKnown(plug.money?.ways);
  useLive(plug.holdings);
  useLive(plug.account);
  const go = (d: MoneyDraft | null, ok: boolean): void => {
    // Only what comes to the wallet can be paid with.
    const on = pays && d?.do === 'move' && d.to === 'wallet' ? { pays } : {};
    if (d && ok) open('go', { k: 'suremoney', draft: d, ...on }, true);
  };
  // It opened on "Withdraw" and slid over to "Add money" once the empty wallet was read. A slow answer never keeps the form away.
  const [holds, letGo] = useState(true);
  useEffect(() => {
    if (!unsure) return;
    const late = setTimeout(() => letGo(false), 2500);
    return () => clearTimeout(late);
  }, [unsure]);
  if (unsure && holds)
    return (
      <div className="m-form">
        <p className="m-note" role="status">
          Reading your wallet…
        </p>
      </div>
    );
  /** A withdrawal stays one, to an address too. */
  const shown: Mode = t.out && t.mode === 'send' ? 'move' : t.mode;
  return (
    <div
      className="m-form"
      data-open={(t.mode !== 'add' && t.text !== '') || undefined}
      data-to={t.mode === 'send' && (!pay || t.outside) ? 'address' : undefined}
    >
      <Lens<Mode>
        of={[
          // the same word as on Home for the same thing
          ['move', shown !== t.mode || isOut(t) ? 'Withdraw' : 'Move'],
          ['send', pay ? 'People' : 'Send'],
          ['add', 'Add money'],
        ]}
        on={shown}
        set={(mode) => {
          if (t.out && mode === shown) return;
          if (mode === 'send' && pays?.k === 'pay') open('', pays);
          // Whoever clicked "Send" before People loaded opened the address form: keep it instead of yanking it away when People arrives.
          else
            set({
              mode,
              text: '',
              asked: null,
              paying: null,
              outside: mode === 'send' && !pay,
              ...(t.out ? { who: null, ...leaves() } : {}),
            });
        }}
        label="What you want to do"
      />
      <div className="m-inside" key={shown}>
        {t.mode === 'move' ? (
          <MoveForm t={t} set={set} go={go} />
        ) : t.mode === 'send' && pay && !t.outside ? (
          <GlassPay
            key={JSON.stringify(t.asked)}
            asked={t.asked ?? {}}
            flows={(paying) => set({ paying })}
            address={(one) => {
              set({
                outside: true,
                paying: null,
                ...(one ? { who: { address: one.to, name: null }, asset: 'USDC', text: one.amount ?? '', note: one.note ?? '' } : {}),
              });
              if (one) toAmount();
            }}
          />
        ) : t.mode === 'send' ? (
          <SendForm t={t} set={set} go={go} />
        ) : (
          <AddForm set={set} />
        )}
      </div>
    </div>
  );
}
/** The two ends of a withdrawal, in words: nobody has to know that an address is found somewhere else. */
const Out = ({ on, set }: { on: Where | 'address'; set: Set }): JSX.Element => (
  <>
    <button
      type="button"
      role="radio"
      aria-checked={on === 'wallet'}
      aria-label={NAME.wallet}
      title={NAME.wallet}
      onClick={() => {
        if (on === 'wallet') return;
        set({ mode: 'move', from: 'trading', to: 'wallet', outside: false, who: null, ...leaves() });
        toAmount();
      }}
    >
      <Sign of={SIGN.wallet} />
      {on === 'spending' ? null : <b>{NAME.wallet}</b>}
    </button>
    <button
      type="button"
      role="radio"
      aria-checked={on === 'address'}
      onClick={() => {
        if (on !== 'address') set({ mode: 'send', outside: true, who: null, note: '', asset: 'USDC', ...leaves('trading') });
      }}
    >
      <Sign of="out" />
      <b>An address</b>
    </button>
  </>
);
type Forms = { t: Till; set: Set; go(d: MoneyDraft | null, ok: boolean): void };
function MoveForm({ t, set, go }: Forms): JSX.Element {
  const plug = usePlug(),
    step = useStep('wallet'),
    money = plug.money!,
    ways = waysOf(plug),
    way = ways.find((w) => w.from === t.from && w.to === t.to && usd(w.asset)),
    d = draftOf(plug, t),
    v = d ? money.preview(d) : null,
    bad = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    ok = !!d && bad?.weight !== 'stops' && !way?.off,
    places = useSomeRead(money.places),
    m = useMarket(v?.risk?.market),
    frozen = useFrozen(plug),
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    both = outToAddress(plug, t.from);
  useKnown(safeOn ? plug.safeMoney?.status : undefined);
  const safeDip = safeOn && d && ok ? plug.safeMoney!.checkMove(d) : null;
  const end = (side: 'from' | 'to'): JSX.Element => {
    const w = t[side],
      other = side === 'from' ? t.to : t.from,
      p = places.find((x) => x.where === w),
      most = side === 'from' ? canGo(way) : null;
    return (
      <div className="m-end">
        <span className="m-side">{side === 'from' ? 'From' : 'To'}</span>
        <div className="m-pick" role="radiogroup" aria-label={side === 'from' ? 'From' : 'To'}>
          {side === 'to' && both ? <Out on={t.to} set={set} /> : null}
          {placesOf(plug)
            .filter((x) => side === 'from' || !both || x === 'spending')
            .map((x) => (
              <button
                key={x}
                type="button"
                role="radio"
                aria-checked={x === w}
                aria-label={NAME[x]}
                title={NAME[x]}
                onClick={() => set(x === other ? { from: t.to, to: t.from } : side === 'from' ? { from: x } : { to: x })}
              >
                <Sign of={SIGN[x]} />
                {x === w ? <b>{NAME[x]}</b> : null}
              </button>
            ))}
        </div>
        <small>
          {side === 'from'
            ? most
              ? frozen
                ? `${gets(most)}, frozen`
                : `${gets(most)} can go`
              : ''
            : p && !both
              ? p.read === 'unknown'
                ? 'Not read'
                : cash(p.value)
              : ''}
        </small>
      </div>
    );
  };
  return (
    <>
      <div className="m-ends">
        {end('from')}
        <button
          type="button"
          className="m-turn"
          aria-label="The other way round"
          title="The other way round"
          onClick={() => set({ from: t.to, to: t.from })}
        >
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M5.200 3v10M2.700 10.500 5.200 13l2.500-2.500M10.800 13V3M8.300 5.500 10.800 3l2.500 2.500" />
          </svg>
        </button>
        {end('to')}
      </div>
      <Amount
        text={t.text}
        set={(text) => set({ text })}
        most={canGo(way)}
        asset="USDC"
        wrong={bad?.weight === 'stops'}
        go={() => go(d, ok)}
      />
      <Chips
        on={t.text}
        of={[
          ['$100', '100'],
          ['$500', '500'],
          ['$1,000', '1000'],
          ['$5,000', '5000'],
          ['All', cents(canGo(way))],
        ]}
        set={(text) => set({ text })}
      />
      {bad ? <Trouble>{bad.words}</Trouble> : null}
      <Keeps v={v} />
      {way?.off && way.off.words !== bad?.words ? <Trouble>{way.off.words}</Trouble> : null}
      <div className="m-facts">
        <Lands d={{ asset: 'USDC', from: t.from, to: t.to }} v={v?.way ? v : null} />
        <Costs way={way} v={v} />
        {v?.risk?.after && m && v.risk.before !== v.risk.after ? (
          <Fact name={`${m.base} liquidation moves to`}>
            <i>{priced(m, v.risk.before)}</i> {priced(m, v.risk.after)}
          </Fact>
        ) : null}
      </div>
      {safeDip?.is === 'dip' && safeDip.line ? (
        <div className="m-safe-dip" role="status">
          <p>{safeDip.line.words}</p>
          <div className="m-safe-acts">
            <button type="button" className="m-go m-leave" onClick={() => set({ text: '' })}>
              {safeDip.line.button ?? 'Cancel move'}
            </button>
            <button type="button" className="m-quiet m-still" onClick={() => go(d, ok)}>
              Still move
            </button>
          </div>
        </div>
      ) : (
        <Bright off={!ok} press={() => go(d, ok)} step={step}>
          {d ? 'Review' : 'Type how much'}
        </Bright>
      )}
    </>
  );
}
/** Whether a code is needed is known only once our service answers, so it is said as what may come. */
const asksFor = (needs: readonly string[]): string => `your signature${needs.includes('code') ? ', and a code if you’re asked' : ''}`;
/** The way this very amount goes says more than the way as it is listed, and it is what the review says. */
function Costs({ way: listed, v }: { way: Way | undefined; v: MoneyPreview | null }): JSX.Element | null {
  const way = v?.way ?? listed;
  if (!way) return null;
  const fee = v?.fee ?? way.fee;
  return (
    <>
      <Fact name="Fee" title={way.feeWords}>
        {fee === null ? way.feeWords : feeAhead({ fee, way, ...(v?.gas ? { gas: v.gas } : {}) })}
      </Fact>
      {v?.arrives ? (
        <Fact name="Arrives">
          <strong>{sumIn(way.asset, v.arrives)}</strong>
        </Fact>
      ) : null}
      <Fact name="Takes about">
        {way.takes === null ? 'Not known' : way.takes < 90 ? `${way.takes} seconds` : `${Math.round(way.takes / 60)} minutes`}
      </Fact>
      {way.needs.length ? <Fact name="Asks you for">{asksFor(way.needs)}</Fact> : null}
    </>
  );
}
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
function SendForm({ t, set: put, go }: Forms): JSX.Element {
  /** Whoever wrote or chose something here keeps this form, also when paying by name is read only afterwards. */
  const set: Set = (x) => put({ outside: true, ...x });
  const plug = usePlug(),
    open = useOpen(),
    step = useStep('wallet'),
    money = plug.money!,
    pay = usePay(),
    people = useKnown(money.people) ?? [],
    ways = waysOf(plug).filter((w) => w.to === 'somebody' && !!w.most && isDec(w.most) && cmp(w.most, '0') > 0),
    from = fromOf(plug, t),
    /** A withdrawal names trading also when nothing of it can go: then it says why, and the wallet stands beside it to be chosen. */
    froms = t.out ? [...new Set<Where>(['trading', ...payers(plug, t.asset)])] : payers(plug, t.asset),
    /** A withdrawal is of dollars. The coins in the wallet are sent from People. */
    coins = t.out ? [] : [...new Set(ways.map((w) => w.asset))],
    way = ways.find((w) => w.asset === t.asset && w.from === from),
    may = canGo(way),
    /** Why none of it can go to an address now, where that is what was pressed. */
    shut = t.out && !way ? shutOut(plug) : undefined;
  const d = draftOf(plug, t),
    v = d ? money.preview(d) : null,
    bad = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    /** What is wrong with whom it goes to, while no amount is typed. Afterwards the preview says it. */
    refuses = useKnown(money.refusesTo),
    notTo = !d && t.who ? refuses?.(t.who.address) : null,
    ok = !!d && bad?.weight !== 'stops' && (!t.out || !!way),
    first = useFirst(t.out ? null : d, !ok && !step),
    brings = first?.move ?? null,
    next = (): void => (brings ? open('first', brings) : go(d, ok)),
    [to, type] = useState(''),
    stranger = !!t.who && !personAt(people.slice(0, 5), t.who.address),
    [fresh, show] = useState(false),
    line = useTellsRoom(),
    frozen = useFrozen(plug),
    name = !looksUpNames(plug) && !!to.trim() && !/^0(x|$)/i.test(to.trim()),
    stays = staysHome(plug),
    asks = fresh || (!people.length && !t.who),
    asked = useRef(asks);
  // The people were read only now and stand where the cursor was.
  useOn([asks], () => {
    if (asked.current && !asks && !t.who && nowhere()) toAmount();
    asked.current = asks;
  });
  const accept = (address: string): void => {
    set({ who: { address, name: null } });
    show(false);
    toAmount();
  };
  /** Somebody else, or the same address once more to correct it. */
  const anew = (): void => {
    show(true);
    type(stranger ? t.who!.address : '');
    set({ who: null });
  };
  const take = (): void => {
    const handle = pay && handleIn(to);
    if (handle)
      set({
        outside: false,
        ...leaves(),
        who: null,
        text: '',
        asked: {
          names: [handle],
          ...(isDec(t.text) && usd(t.asset) ? { amount: t.text } : {}),
          ...(t.note.trim() ? { note: t.note.trim() } : {}),
        },
      });
    else if (pay && line && putAs(to)?.is === 'line') line(to.trim());
    else if (to.trim().length > 10 && !name) accept(to.trim());
  };
  // While nobody is chosen, an address pasted before any field was touched, or over the amount, is who gets it. Its review still shows all of it.
  const pasted = useEffectEvent((e: ClipboardEvent): void => {
    const on = document.activeElement,
      address = e.clipboardData?.getData('text').trim() ?? '';
    if (t.who || !ADDRESS.test(address) || (on && on !== document.body && !on.closest('.m-amount'))) return;
    e.preventDefault();
    accept(address);
  });
  useEffect(() => {
    const hear = (e: ClipboardEvent): void => pasted(e);
    document.addEventListener('paste', hear);
    return () => document.removeEventListener('paste', hear);
  }, []);
  return (
    <>
      {t.out ? (
        <div className="m-ends">
          <div className="m-end">
            <span className="m-side">From</span>
            <div className="m-pick" role="radiogroup" aria-label="From">
              {froms.map((x) => (
                <button
                  key={x}
                  type="button"
                  role="radio"
                  aria-checked={x === from}
                  aria-label={NAME[x]}
                  title={NAME[x]}
                  onClick={() => set({ pay: x })}
                >
                  <Sign of={SIGN[x]} />
                  {x === from ? <b>{NAME[x]}</b> : null}
                </button>
              ))}
            </div>
            <small>{may ? (frozen ? `${gets(may)}, frozen` : `${gets(may)} can go`) : sendUnread(plug, from) ? 'Not read' : ''}</small>
          </div>
          <div className="m-end">
            <span className="m-side">To</span>
            <div className="m-pick" role="radiogroup" aria-label="To">
              <Out on="address" set={set} />
            </div>
          </div>
        </div>
      ) : pay ? (
        <p className="pay-back">
          <span>To an address, on its network</span>
          <button type="button" onClick={() => set({ outside: false, who: null, text: '', asked: null })}>
            Pay by name
          </button>
        </p>
      ) : null}
      {people.length ? (
        <div className="m-people">
          {people.slice(0, 5).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={t.who?.address === p.address}
              onClick={() => {
                set({ who: { address: p.address, name: p.name } });
                show(false);
                toAmount();
              }}
              title={p.address}
            >
              <Dot name={p.name ?? p.address} />
              <b>{p.name ?? short(p.address)}</b>
              <small>{p.times === 0 ? 'new' : p.times === 1 ? 'once' : `${p.times} times`}</small>
            </button>
          ))}
          <button type="button" aria-pressed={fresh || stranger} onClick={anew}>
            <i className="m-dot new">
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M8 3.500v9M3.500 8h9" />
              </svg>
            </i>
            <b>{stranger ? (nameAt(people, t.who!.address) ?? short(t.who!.address)) : 'New'}</b>
            <small>{stranger ? 'new' : 'address'}</small>
          </button>
        </div>
      ) : null}
      {asks ? (
        <label className="m-line">
          <span>To</span>
          <input
            autoFocus={fresh || t.out}
            value={to}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              const raw = e.target.value;
              type(raw);
              set({});
              const trimmed = raw.trim();
              if (ADDRESS.test(trimmed)) accept(trimmed);
            }}
            onBlur={take}
            onKeyDown={(e) => {
              if (pressedEnter(e)) take();
            }}
          />
        </label>
      ) : null}
      {name && !t.who ? (
        pay && handleIn(to) ? (
          <p className="m-note">{`Press Enter to pay @${handleIn(to)} by name.`}</p>
        ) : pay && line && putAs(to)?.is === 'line' ? null : (
          <Trouble>{PASTE}</Trouble>
        )
      ) : null}
      {/* All of it, to hold against what somebody sent them. */}
      {t.who && !nameAt(people, t.who.address, t.who.name) ? (
        <p className="m-address m-whom">
          {t.who.address}
          {people.length ? null : (
            <button type="button" onClick={anew}>
              Change
            </button>
          )}
        </p>
      ) : null}
      {notTo ? <Trouble>{notTo}</Trouble> : null}
      {t.who ? (
        <Called key={t.who.address} address={t.who.address} className="m-line" wrong={(words) => <Trouble>{words}</Trouble>} />
      ) : null}
      <Amount text={t.text} set={(text) => set({ text })} most={canGo(way)} asset={t.asset} wrong={bad?.weight === 'stops'} go={next} />
      <Chips
        on={t.text}
        of={
          usd(t.asset)
            ? [
                ['$20', '20'],
                ['$50', '50'],
                ['$100', '100'],
                ['$200', '200'],
                ['$500', '500'],
              ]
            : [
                ['Quarter', part(may, 4)],
                ['Half', part(may, 2)],
                ['All', may ?? '0'],
              ]
        }
        set={(text) => set({ text })}
      />
      {[t.asset, ...coins].some((c) => !usd(c)) ? (
        <div className="m-coins" role="radiogroup" aria-label="What you send">
          {coins.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={c === t.asset}
              title={c === 'USDC' ? 'Dollars' : c}
              onClick={() => {
                set({ asset: c, text: '' });
                toAmount();
              }}
            >
              <Face of={c} />
              {c === t.asset ? <b>{c === 'USDC' ? 'Dollars' : c}</b> : null}
            </button>
          ))}
        </div>
      ) : null}
      {stays && !t.out ? <p className="m-note">{stays}</p> : null}
      <label className="m-line">
        <span>For</span>
        <input
          value={t.note}
          placeholder="Dinner on Friday"
          autoComplete="off"
          onChange={(e) => set({ note: e.target.value })}
          onKeyDown={(e) => entered(e, next)}
        />
      </label>
      {bad ? <Trouble>{bad.words}</Trouble> : null}
      {shut && bad?.weight !== 'stops' ? <Trouble>{shut}</Trouble> : null}
      <Keeps v={v} />
      {first && !first.move ? <Trouble>{first.words}</Trouble> : null}
      <div className="m-facts">
        {froms.length > 1 && !t.out ? (
          <div className="m-fact">
            <span>From</span>
            <div className="m-mini">
              {froms.map((f) => (
                <button key={f} type="button" aria-pressed={f === from} onClick={() => set({ pay: f })}>
                  {NAME[f]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <Lands d={{ asset: t.asset, from, to: null }} v={v?.way ? v : null} />
        <Costs way={way} v={v} />
      </div>
      <Bright
        off={!ok && !brings}
        press={next}
        step={step ?? (first?.move === null ? first.step : undefined)}
        does={brings ? 'first' : undefined}
      >
        {!t.who ? 'Choose who gets it' : first?.move ? `Move ${exact(first.amount)} from trading first` : d ? 'Review' : 'Type how much'}
      </Bright>
      {/* each danger comes as a warning too, and the first of them stands above */}
      {way?.dangers
        .filter((x) => x !== bad?.words)
        .map((x) => (
          <p key={x} className="m-note">
            {x}
          </p>
        ))}
      {t.who ? (
        <div className="columns m-past">
          <Between to={t.who.address} name={nameAt(people, t.who.address, t.who.name)} />
        </div>
      ) : null}
    </>
  );
}
/** Exact fraction of an available balance (Quarter, Half), floored so it never overshoots or turns into scientific notation. */
export const part = (most: Dec | null | undefined, by: number): Dec =>
  most && isDec(most) && cmp(most, '0') > 0 && Number.isInteger(by) && by > 0 ? div(most, String(by), 'floor') : '0';
export function Copy({ text, words = 'Copy' }: { text: string; words?: string }): JSX.Element {
  const [said, tell] = useState('');
  useEffect(() => {
    if (!said) return;
    const x = setTimeout(() => tell(''), 2200);
    return () => clearTimeout(x);
  }, [said]);
  return (
    <button
      type="button"
      className="m-copy"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(text).then(
          () => tell('Copied'),
          () => tell('Mark it and copy it'),
        );
      }}
    >
      {said || words}
    </button>
  );
}
function AddForm({ set }: { set: Set }): JSX.Element {
  const plug = usePlug(),
    money = plug.money!,
    ways = waysOf(plug).filter((w) => w.from === 'outside' && w.network),
    own = waysOf(plug).find((w) => w.from === 'wallet' && w.to === 'trading'),
    [busy, work] = useState(false),
    open = useOpen(),
    begin = useBegin(),
    again = begin ? (
      <button type="button" className="m-also" onClick={() => open('begin', BEGIN)}>
        <Sign of="go" />
        <span>
          <b>{begin.name}</b>
          <small>{begin.more}</small>
        </span>
      </button>
    ) : null;
  return (
    <>
      {begin?.first ? again : null}
      {ways.length ? null : <Why what="The ways to add money" of={[money.ways]} none={NO_WAY_IN} />}
      {ways.map((w) => (
        <div key={w.id} className="m-in">
          <h4>
            Send {usd(w.asset) ? 'USDC dollars' : w.asset} on {w.network} to
          </h4>
          <p className="m-address">{w.address}</p>
          <CopyBig text={w.address ?? ''} />
          {w.dangers.map((x) => (
            <Trouble key={x}>{x}</Trouble>
          ))}
          <div className="m-facts">
            <Fact name="Fee">{w.feeWords}</Fact>
            {w.takes ? <Fact name="Takes about">{w.takes} seconds</Fact> : null}
          </div>
        </div>
      ))}
      <button type="button" className="m-also" onClick={() => set({ ...leaves(), mode: 'move', from: 'wallet', to: 'trading', text: '' })}>
        <Sign of="between" />
        <span>
          <b>Already hold dollars?</b>
          <small>Move it from your wallet to trading</small>
        </span>
        <em>{own?.most ? gets(own.most) : ''}</em>
      </button>
      {begin?.first ? null : again}
      {plug.mode === 'practice' && money.pretend ? (
        <button
          type="button"
          className="m-also"
          disabled={busy}
          onClick={() => {
            work(true);
            void money.pretend!('deposit').finally(() => work(false));
          }}
        >
          <Sign of="in" />
          <span>
            <b>Let some dollars arrive</b>
            <small>To see how it comes in</small>
          </span>
        </button>
      ) : null}
    </>
  );
}
function CopyBig({ text }: { text: string }): JSX.Element {
  const [said, tell] = useState('');
  return (
    <Bright
      press={() => {
        void navigator.clipboard?.writeText(text).then(
          () => tell('Copied'),
          () => tell('Your browser didn’t allow it. Mark it and copy it.'),
        );
      }}
    >
      {said || 'Copy the address'}
    </Bright>
  );
}

/**
 * The review. The same rules as everywhere: read once, the last four of a new address typed and every named risk accepted where the engine asks
 * for them, then held until it fills. It goes out once; a lost answer is looked up and never sent again.
 */
export const Review = (p: { draft: MoneyDraft; leave?: () => void; pays?: Paying | null }): JSX.Element => (
  <Anew>
    <Transfer {...p} />
  </Anew>
);
function Transfer({ draft, leave, pays }: { draft: MoneyDraft; leave?: () => void; pays?: Paying | null }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    wallet = useStep('wallet'),
    money = plug.money!,
    open = useOpen(),
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    [state, turn] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false);
  useKnown(safeOn ? plug.safeMoney?.status : undefined);
  const safeDip = safeOn ? plug.safeMoney!.checkMove(draft) : null;
  const isDip = safeDip?.is === 'dip' && safeDip.line !== null;
  useAsking();
  useGoing(state === 'sending');
  const look = useReview<MoneyDraft, MoneyReviewed>(draft, (d) => money.review(d), state !== 'read', 0),
    { r, no, awake } = look,
    // Refused for their limit: the page of a higher one, where that would let it go.
    raise = useRaise(
      no && !r && draft.do === 'send' && draft.asset === 'USDC' && draft.from === 'wallet' && draft.amount !== 'all' ? draft.amount : null,
    ),
    step = look.retired ? look.step : (wallet ?? raise),
    { waits, retry } = waitsFor(look),
    v = r?.preview,
    speech = useBroughtBy(draft),
    { say, heard } = speech,
    asks = useAsked(money, draft, r),
    must = useMust(draft, r),
    asked = !!must.asks,
    ready = awake && must.all,
    first = useFirst(draft, !!no && !step && state === 'read', look.again),
    brings = first?.move ?? null;
  const who = draft.do === 'send' ? personAt(known(money.people.read()), draft.to) : null,
    m = useMarket(v?.risk?.market),
    ask = useRef<HTMLInputElement>(null),
    box = useRef<HTMLDivElement>(null),
    typed = (x: Dec | null | undefined): string => speech.money(typedIn(draft, x));
  const go = (): void => {
    if (!r || !ready || once.current || state !== 'read') return;
    once.current = true;
    turn('sending');
    fail(null);
    money.send(r, must.given).then(
      (o) => {
        if (o.result === 'refused') {
          once.current = false;
          turn('read');
          fail(o.words);
          return;
        }
        turn('sent');
        if (draft.do === 'move' && draft.from === 'trading' && (draft.to === 'wallet' || draft.to === 'spending')) {
          plug.safeMoney?.markWinHandled();
        }
        did(plug, {
          words:
            draft.do === 'send'
              ? `Send ${typed(v?.amount)} to ${who?.name ?? short(draft.to)}`
              : `${isOut(draft) ? 'Withdraw' : 'Move'} ${typed(v?.amount)}`,
          ...backOf(money, o.move, draft),
        });
        void sign(money, o.move).finally(() => open('done', { k: 'move', id: o.move, ...(pays ? { pays } : {}) }, true));
      },
      () => {
        turn('sent');
        fail(say('Unconfirmed. It may have been sent, so it won’t be sent again. Check Activity.'));
      },
    );
  };
  useEffect(() => {
    if (!asked) return;
    ask.current?.focus({ preventScroll: true });
    // In a low window it lies further down than the foot.
    ask.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asked]);
  return (
    <div className="m-form review" ref={box}>
      <h3>
        {draft.do === 'send'
          ? `Send to ${who?.name ?? 'this address'}`
          : draft.to === 'wallet'
            ? say('Withdraw to your wallet')
            : `Move to ${AT[draft.to]}`}
      </h3>
      {/* It stands here until the exchange took it, so it is the amount that its card and its receipt go on with. */}
      <strong className="m-sum">{amountIs(carried(asks), typed, say('All of it'))}</strong>
      {no || bad ? (
        <Trouble>{heard((bad ?? no)!, NOT_NOW)}</Trouble>
      ) : (
        <p className="m-lead">{waits ? heard(waits, 'One moment…') : reviewSays(r!, plain(r!.words), speech)}</p>
      )}
      {first && !first.move ? <Trouble>{first.words}</Trouble> : null}
      {retry && !bad && !(step && !r) ? (
        <button type="button" className="press m-again" onClick={() => void retry.start()}>
          {heard(retry.words)}
        </button>
      ) : null}
      {r?.changed?.map((x) => (
        <Trouble key={x}>{heard(x, 'An amount changed since your review. Review it again.')}</Trouble>
      ))}
      {v?.problems.map((p) => (
        <Trouble key={p.words}>{heard(p.words)}</Trouble>
      ))}
      <Keeps v={v} />
      {draft.do === 'send' ? <p className="m-address">{draft.to}</p> : null}
      {v ? (
        <div className="m-facts">
          <Fact name={say('Leaves')}>{typed(v.amount)}</Fact>
          <Fact name={say('Fee')}>{feeSays(v, speech)}</Fact>
          <Fact name={say('Arrives')}>
            <strong>{typed(v.arrives)}</strong>
          </Fact>
          {v.takes ? <Fact name={say('Takes about')}>{lasts(v.takes, speech)}</Fact> : null}
          {draft.do === 'send' && v.way?.network ? <Fact name="It goes as">{`${v.way.asset} on ${v.way.network}`}</Fact> : null}
          <Lands
            sure
            still={state !== 'read'}
            d={{ asset: draft.asset, from: draft.from, to: draft.do === 'move' ? draft.to : null }}
            v={v}
          />
          {v.risk?.after && m ? (
            <Fact name={`${m.base} liquidation moves to`}>
              <i>{priced(m, v.risk.before)}</i> {priced(m, v.risk.after)}
            </Fact>
          ) : null}
        </div>
      ) : null}
      {must.asks ? (
        <label className="m-line four">
          <span>{must.asks}</span>
          <input
            ref={ask}
            data-main=""
            value={must.four}
            maxLength={4}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => must.type(e.target.value)}
            onKeyDown={(e) => {
              if (pressedEnter(e) && ready) box.current?.querySelector<HTMLElement>('button.hold')?.focus({ preventScroll: true });
            }}
          />
        </label>
      ) : null}
      {must.risks.map((x) => (
        <label key={x.id} className="m-check">
          <input type="checkbox" checked={must.agreed(x)} onChange={(e) => must.agree(x, e.target.checked)} />
          <span>{riskSays(x, speech)}</span>
        </label>
      ))}
      {r && state === 'read' && must.missing ? <p className="m-note">{heard(must.missing, 'Accept the line above first.')}</p> : null}
      {r?.steps.length ? (
        <>
          <h4>{say('What happens then')}</h4>
          <ol className="m-steps">
            {r.steps.map((x, i) => (
              <li key={i}>
                <i />
                {stepSays(plain(x), draft.from, speech)}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      {/* It stands there from the first picture on, and everything else comes in above it. */}
      <div className="r-foot">
        <WalletAsking />
        {isDip && state === 'read' ? (
          <div className="m-safe-dip" role="status">
            <p>{safeDip!.line!.words}</p>
            <button
              type="button"
              className="m-go m-leave"
              onClick={() =>
                leave ? leave() : open('go', { k: 'shift', from: draft.from, to: draft.do === 'move' ? draft.to : 'wallet' }, true)
              }
            >
              {safeDip!.line!.button ?? 'Cancel move'}
            </button>
          </div>
        ) : null}
        {step && !r ? (
          <Bright press={() => {}} step={{ ...step, words: heard(step.words) }}>
            {null}
          </Bright>
        ) : first && (brings || first.step) ? (
          <Bright press={() => brings && open('go', brings, true)} step={brings ? undefined : first.step}>
            {first.move ? `Move ${exact(first.amount)} from trading first` : null}
          </Bright>
        ) : (
          <Hold
            thumb
            off={!r || !ready || state !== 'read'}
            unsent={state === 'read' && !must.missing ? unsent : undefined}
            duration={isDip ? safeDip!.holdMs : undefined}
            go={go}
          >
            {state === 'sending'
              ? say('Sending…')
              : state === 'sent'
                ? say('Sent')
                : draft.do === 'send'
                  ? `Hold to send ${amountIs(draft.from === 'wallet' ? carried(asks) : asks.amount, typed)}`
                  : speech.lang === 'en'
                    ? `Hold to ${isOut(draft) ? 'withdraw' : 'move'} ${amountIs(asks.amount, typed)}`
                    : asks.amount === null
                      ? say('Hold to bring all of it')
                      : say('Hold to bring {amount}', { amount: typed(asks.amount) })}
          </Hold>
        )}
      </div>
    </div>
  );
}

/** As long as nothing left, a move is called back. After that only the words are left. */
const backOf = (money: Money, id: string, d: MoneyDraft): Pick<Did, 'undo' | 'why'> => ({
  undo: {
    words: d.do === 'send' ? 'what you sent' : d.to === 'wallet' ? 'the withdrawal' : 'the move',
    still: () => {
      const m = known(money.moves.read())?.find((x) => x.id === id);
      return !!m && m.canStop && !m.endedAt;
    },
    do: {
      to: 'work',
      run: async () => {
        const r = await money.reply(id, 'stop').catch(() => ({ refused: 'x', words: 'No response. Check again in a moment.' }));
        return 'refused' in r
          ? { to: 'told', words: r.words, good: false }
          : { to: 'told', words: 'Called back. Nothing was sent.', good: true };
      },
    },
  },
  // Also when no answer came, or when it was called back somewhere else.
  why: 'It can’t be called back from here right now. Check Activity for its status.',
});
type Reply = Parameters<Money['reply']>[1];
function useReply(id: string): { busy: boolean; bad: string | null; reply(x: Reply): Promise<boolean> } {
  const money = usePlug().money!,
    [bad, say] = useState<string | null>(null),
    [busy, work] = useState(false);
  return {
    busy,
    bad,
    reply: async (x) => {
      if (busy) return false;
      work(true);
      say(null);
      const r = await money.reply(id, x).catch(() => ({ refused: 'x', words: 'No response. Check again in a moment.' }));
      work(false);
      if ('refused' in r) {
        say(r.words);
        return false;
      }
      if (typeof x === 'object' && 'code' in x) void sign(money, id);
      return true;
    },
  };
}
/** Money that stands still until the person does something. It is answered right here. */
export function Waits({ m }: { m: Move }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    { busy, bad, reply } = useReply(m.id),
    [code, type] = useState(''),
    need = m.needs!,
    six = /^\d{6}$/.test(code),
    send = (): void => {
      if (six && !busy)
        void reply({ code }).then((ok) => {
          if (ok) type('');
        });
    };
  return (
    <div className="m-wait">
      <button type="button" className="m-wait-head" onClick={() => open('', { k: 'move', id: m.id })}>
        <b>
          {sumOf(m.asset, carried(m))} waits for {need.what === 'code' ? 'your code' : need.what === 'signature' ? 'your signature' : 'you'}
        </b>
        <small>
          From {endWords(m.from)} to {endWords(m.to)}
          {m.arrives ? afterFee(m) : ''}
        </small>
      </button>
      {need.what === 'code' ? (
        <div className="m-code">
          <label className={six ? 'full' : ''}>
            {Array.from({ length: 6 }, (_, i) => (
              <i key={i} className={i === Math.min(5, code.length) ? 'at' : ''}>
                {code[i] ?? ''}
              </i>
            ))}
            <input
              value={code}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              aria-label="The six digits from your authenticator"
              onChange={(e) => type(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => {
                if (pressedEnter(e)) send();
              }}
            />
          </label>
          <button type="button" className="m-act" aria-disabled={!six || busy || undefined} onClick={send}>
            Confirm
          </button>
        </div>
      ) : (
        <div className="m-code">
          <span>{need.words}</span>
          <button
            type="button"
            className="m-act"
            aria-disabled={busy || undefined}
            onClick={() => void reply(need.what === 'signature' ? { signature: 'yes' } : 'go on')}
          >
            {need.what === 'signature' ? 'Sign it' : 'Go on'}
          </button>
        </div>
      )}
      <p>
        {bad ?? (need.what === 'code' ? (plug.mode === 'practice' ? 'Any six digits work here.' : need.words) : m.now.words)}
        {m.canStop ? (
          <button type="button" onClick={() => void reply('stop')}>
            Call it back
          </button>
        ) : null}
      </p>
    </div>
  );
}
/** What a payment waited for has arrived: the payment stands there again by itself. */
export function useCameFor(page: Page | undefined, goOn: () => void): void {
  const { money } = usePlug(),
    pays = page?.k === 'move' && !!page.pays,
    moved = useKnown(pays ? money?.move(page.id) : undefined),
    here = pays && moved?.state === 'arrived' ? keyOf(page) : null;
  useOn([here], () => {
    if (here !== null) goOn();
  });
}
/** One move, from its first second to its last. */
export function MoveCard({ id }: { id: string }): JSX.Element {
  const { move: m, why } = useMove(id),
    { busy, bad, reply } = useReply(m?.id ?? id),
    speech = useBroughtIn(m),
    { say, heard } = speech;
  // Also where only this card is closed and the room behind it stays.
  useAsking();
  if (!m)
    return (
      <div className="m-form">
        <h3>{say('This move')}</h3>
        <p className="m-lead">{why ? heard(why) : why}</p>
      </div>
    );
  const o = moveSays(m, speech, plain);
  return (
    <div className="m-form review">
      {m.bankDelivery?.currency === 'IDR' ? <TestMoney /> : null}
      <h3>{o.lead}</h3>
      <strong className="m-sum">{o.figure}</strong>
      <p className="m-lead">{o.under}</p>
      {o.now ? <p className="m-lead">{o.now}</p> : null}
      <WalletAsking />
      {m.problem ? <Trouble>{heard(m.problem)}</Trouble> : null}
      {bad ? <Trouble>{heard(bad)}</Trouble> : null}
      <div className="m-facts">
        <Fact name={say('From')}>{heard(cap(endWords(m.from)))}</Fact>
        <Fact name={say('To')}>{heard(cap(endWords(m.to)))}</Fact>
        {o.facts.map(([name, value, arrival]) => (
          <Fact key={name} name={name}>
            {arrival ? <strong>{value ?? '–'}</strong> : value}
          </Fact>
        ))}
        <Fact name={say('Began')}>{`${speech.date(day(m.startedAt), m.startedAt)}, ${hour(m.startedAt)}`}</Fact>
      </div>
      <h4>{say('Step by step')}</h4>
      <ol className="m-steps">
        {m.steps.map((s, i) => (
          <li key={i} className={s.state}>
            <i />
            {stepSays(s.words, m.from.where, speech)}
            <small>
              {s.state === 'now'
                ? say('now')
                : s.at
                  ? when(s.at) === hour(s.at)
                    ? hour(s.at)
                    : `${speech.date(day(s.at), s.at)}, ${hour(s.at)}`
                  : s.due}
            </small>
          </li>
        ))}
      </ol>
      {m.canStop && !m.endedAt ? (
        <button type="button" className="m-quiet" onClick={() => void reply('stop')}>
          {say('Call it back, nothing sent yet')}
        </button>
      ) : null}
      {m.raise && !m.endedAt ? (
        <p className="m-note">
          <button type="button" className="m-act" aria-disabled={busy || undefined} onClick={() => void reply({ raise: m.raise!.most })}>
            {say('Raise the fee to at most {amount}', { amount: speech.money(sumIn(m.raise.asset, m.raise.most)) })}
          </button>{' '}
          {say('The network hasn’t taken it yet. It stays one payment and goes through once.')}
        </p>
      ) : null}
      <SplitIt of={splitOf(m)} className="m-quiet" />
      {m.proof ? <p className="m-note">{proofSays(m.proof.words, speech)}</p> : null}
    </div>
  );
}
const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);
