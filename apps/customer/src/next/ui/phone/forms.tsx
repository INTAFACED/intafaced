import { canGo } from '../../base/can-go.ts';
import { fieldReads, withoutDoubt, type Counts } from '../../base/command/field-number.ts';
import { WhichNumber } from '../columns/which-number.tsx';
import { noBetter, noLess } from '../../base/cents.ts';
import { SpreadField, spreadBudget, useSlips } from '../columns/spread';
/**
 * The phone's own forms. One amount, typed or picked (25, 50, 75 %, the most); a stop or a target dragged on a small chart or picked by distance;
 * what it can cost and bring right under it; and the button to the review always at the bottom, above the keyboard. Underneath they ask the
 * engine exactly what the desktop's forms ask, and nothing goes out without the review.
 */
import { Condition, KINDS, TellInside } from '../alerts/later.ts';
import { alertSubtext, hasPlace, isOpen, followsName, goesSays } from '../../base/alerts.ts';
import { TRAIL_WAYS, trailBehind, trailLabel, TRAILS } from '../../base/trail.ts';
import { ManualMark } from '../../base/manual-mark.tsx';
import { useTrail } from '../../base/use-trail.ts';
import { holds, standingAims } from '../../base/targets.ts';
import { standingFields, useTargets } from '../../base/use-targets.ts';
import { BecauseOf } from '../columns/because.tsx';
import { MoreTargets, TargetList } from '../columns/target-list.tsx';
import { LossLine } from '../columns/LossLine.tsx';
import { NotOwned, Opened, StartsWith, WithStop } from '../first/with-stop.tsx';
import { OrderNote } from '../columns/note.tsx';
import { SmallerLine } from '../columns/SmallerLine.tsx';
import { leastOf } from '../../base/smaller-next.ts';
import { useSmallerNext } from '../../base/use-smaller-next.ts';
import { LOSS_EMPTY, LOSS_LEVERAGE, LOSS_QUESTION, LOSS_SHARES, lossStop, NO_RANGE } from '../../base/loss.ts';
import { firstAmounts, firstQuestion, useBegins } from '../../base/first-order.ts';
import { useStranger } from '../../base/never-ordered.ts';
import { useLossUnit } from '../../base/use-loss-unit.ts';
import { heldByUs, openPart } from '../../base/cover.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { impactLine } from '../../base/draft-impact-words.ts';
import { useFrozen } from '../../base/frozen.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { cover, veil } from '../../base/veil.ts';
import { isWithout, stillGoes } from '../../base/fired.ts';
import { noStopStatus, stopAction, stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import { startsAt, stopFor, tradesNow } from '../../base/their-stop.ts';
import { marginStore, needsAccount, STOP_DISTANCE, ticketOptions, ticketStop } from '../../base/ticket-terms.ts';
import { readMargin, ticketTerms } from '../../base/ticket-begins.ts';
import { when as at_ } from '../../base/locale.ts';
import { useBackAgain, type BackAgain, type PhoneTyped } from './unsent.ts';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FocusEvent,
  type JSX,
  type ReactNode,
} from 'react';
import { goesItself } from '../../base/distance.ts';
import { did } from '../../base/command/did.ts';
import { atItsEnd } from '../../base/at-price.ts';
import { abs, add, cmp, div, isDec, plain as decimalText, min, mul, neg, sub, toStep, isZero, toPixel } from '../../base/dec.ts';
import { percent, stopAway, stopsAway } from '../../base/offer.ts';
import { aheadAt, atStop, losesAt, reviewStop, winsAt, endLabel, onLine, sinceAt, STOP_SAYS } from '../../base/exits.ts';
import { aheadSays, asItStands, exitChange, endAhead, endAt, endMakes, splitSays, splitStops } from '../../base/held.ts';
import { FIRST_RISK, RISKS, riskOf } from '../../base/risk.ts';
import { NOT_YET } from '../../base/known.ts';
import { ALERT_SAVING, ALERT_SET, PRICE_ALERT, SAVE_ALERT, alertCondition, useWhileOpen } from '../../base/tell-here.ts';
import { useLive } from '../../base/use-live.ts';
import { beginReview } from '../../base/warm-review.ts';
import type { Bill, Dec, Draft, Live, Market, MarketId, Preview, Problem, Quote, Side, Size } from '../../plug.ts';
import type { MoneyDraft, MoneyPreview, SaleAsk, Where } from '../../plug/money.ts';
import type { SafeMoneySetting } from '../../plug/safe-money.ts';
import type { Mark } from '../columns/chart.tsx';
import { buysWith } from '../../base/free-in.ts';
import { outToAddress, placesOf, sendUnread, shutOut, youCanUse } from '../columns/can-pay.ts';
import { useFirst } from '../columns/money-asked.ts';
import { REDUCTIONS, useTradeAmount } from '../columns/trade-amount.ts';
import { useTrouble } from '../columns/trouble.ts';
import { useMarks } from '../columns/coin.tsx';
import { Away, Face, MovedIn, Price, Sign, plain, useKnown, useMarket, usePlug, type Step, useSomeRead } from '../columns/kit.tsx';
import { stepOf, useDoor, useStepOf, typedNumber, useAsset, useHeld, useSaleBalance, useStep, useFreeIn } from '../columns/pieces.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { Called, nameAt } from '../columns/called.tsx';
import { plainly, useWhole } from '../columns/number.ts';
import { useMarginForm, type End as Ending, type Way } from '../columns/margin.ts';
import { known } from '../columns/trail.ts';
import { lies } from '../glass/sums.tsx';
import { Aged } from './aged.tsx';
import { PhoneCandles } from './candles.tsx';
import { feeAhead } from '../columns/outcome.ts';
import { costs, exact, gets, makes } from './cents.ts';
import { Finger } from './finger.tsx';
import { ProSwitch } from './pro-switch.tsx';
import { ProForm, usePro, type ProProps } from './pro-way.ts';
import { Slider } from './slider.tsx';
import { useOpens } from './opens.ts';
import { useTyping } from './keyboard.ts';
import { placeOf } from './place.ts';
import { tick } from './touch.ts';
import { useOften } from './often.ts';
import type { Page } from '../columns/trail.ts';
import { Fresh } from '../columns/fresh.tsx';
import { WalletLeft } from '../pay/wallet-asks.tsx';
import { useKept } from '../columns/kept.ts';
import { withoutOne } from '../columns/no-stop.ts';
import { useMeant } from '../columns/meant.ts';
import { Why } from '../columns/state.tsx';
import { useNoneInTrading } from '../columns/state-move.tsx';

const NO_BILLS_FEED: Live<readonly Bill[]> = still<readonly Bill[]>({ is: 'known', value: [], at: 0 });
const NO_SAFE_SETTING_FEED: Live<SafeMoneySetting> = still<SafeMoneySetting>({
  is: 'known',
  value: { target: null, updatedAt: null, winHandledAt: null },
  at: 0,
});

/** The chart draws a grip on the line that can be dragged; the finger itself is read around it. */
const GRIP = (): void => {};
const NEVER: Live<Quote> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const SHARES = [
  ['25%', '0.25'],
  ['50%', '0.5'],
  ['75%', '0.75'],
  ['Max', '1'],
] as const;
const worst = <P extends { weight: string; words: string }>(all: readonly P[] | undefined): P | undefined =>
  all?.find((p) => p.weight === 'stops') ?? all?.[0];
const good = (t: string): Dec | null => {
  const x = plainly(t.replace(/[$\s]/g, ''));
  return isDec(x) && cmp(x, '0') > 0 ? x : null;
};

/**
 * What stands in a field while it is typed in, and what it means. The person's own signs stay until they leave it. Half the world's iPhones have
 * a comma on this keyboard and no point, so "12,345" may be twelve and a bit: `counts` says what the field is for, and so which of the two it can be.
 */
export function useTyped(
  value: string,
  set: (t: string) => void,
  counts?: Counts,
): { value: string; onChange(e: Pick<ChangeEvent<HTMLInputElement>, 'target'>): void; left(): void } {
  const [raw, hear] = useState<string | null>(null),
    read = (t: string): string => fieldReads(t, counts, true);
  return {
    value: raw !== null && read(raw) === value ? raw : withoutDoubt(value),
    onChange: (e) => {
      const t = e.target.value.replace(/[^\d.,]/g, '');
      hear(t);
      set(read(t));
    },
    left: () => hear(null),
  };
}

// ---------------------------------------------------------------- the pieces
/** Over an order that reaches nobody's account. */
export const InReplay = (): JSX.Element | null => (usePlug().replayAt === undefined ? null : <i className="in-replay">Replay</i>);
export function Top({ face, name, sub, market }: { face: ReactNode; name: string; sub: string; market?: MarketId | null }): JSX.Element {
  return (
    <div className="c-head f-head">
      <span className="c-face">{face}</span>
      <span className="c-name">
        <b>{name}</b>
        <small>
          <InReplay />
          {sub}
        </small>
      </span>
      {market ? (
        <span className="c-price">
          <b>
            <Price live id={market} />
          </b>
          <Aged
            id={market}
            or={
              <small>
                <MovedIn live id={market} />
              </small>
            }
          />
        </span>
      ) : null}
    </div>
  );
}
/** What the amount means: what the trade is worth, or what it may lose. */
type Basis = 'worth' | 'risk' | 'loss';
const By = ({ on, turn, offer, coins }: { on: Basis; turn(to: Basis): void; offer: boolean; coins: boolean }): JSX.Element => (
  <span className="f-by">
    {([['worth', coins ? 'Size' : 'Worth'], offer ? ['loss', 'Loss'] : ['risk', 'Can lose']] satisfies [Basis, string][]).map(([k, w]) => (
      <button
        key={k}
        type="button"
        aria-pressed={on === k}
        onClick={(e) => {
          e.preventDefault();
          turn(k);
        }}
      >
        {w}
      </button>
    ))}
  </span>
);
/** Hears that somebody began to write an amount: from then on nothing around the form may put another one in its place. */
export const AmountBegun = createContext<() => void>(() => undefined);
/** The one amount. A press on a share writes nothing in the field: the figure it means stands there in grey until somebody types. */
export function Amount({
  label,
  text,
  set,
  unit,
  share,
  pick,
  fills,
  shares = SHARES,
  means,
  wrong,
  have,
  unread,
  tabs,
  count,
}: {
  label: string;
  /** Instead of the label, where the amount can mean one of two things. */ tabs?: ReactNode;
  text: string;
  set(t: string): void;
  unit: string;
  share: string | null;
  pick(s: string | null, word?: string): void;
  /** Its picks are amounts, and `pick` writes them in the field: the word of the one that stands there, or null. */ fills?: string | null;
  shares?: readonly (readonly [string, string])[];
  means?: string | null;
  wrong?: string | null;
  /** How much there is of it, when it is a coin. */ have?: Dec | null;
  /** Nobody knows yet what its shares are of, so none can be pressed. */ unread?: boolean;
  /** The amount can be counted in something else too: a press on its unit does that. */ count?: { to: string; turn(): void };
}): JSX.Element {
  const ref = useRef<HTMLInputElement>(null),
    id = useId(),
    begun = useContext(AmountBegun),
    n = useTyped(text, set, unit === '$' ? 'dollars' : { most: have }),
    enter = (e: Pick<ChangeEvent<HTMLInputElement>, 'target'>): void => {
      begun();
      pick(null);
      n.onChange(e);
    };
  return (
    <>
      {/* It names its field, or a touch beside the figure would press the first of the tabs. */}
      <label className={`f-amount${wrong ? ' wrong' : ''}`} htmlFor={id}>
        {tabs ?? <span>{label}</span>}
        <input
          ref={ref}
          id={id}
          aria-label={label}
          value={share ? '' : n.value}
          placeholder={share ? (means ?? '…') : label === LOSS_QUESTION ? '' : '0'}
          data-meant={share ? '' : undefined}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          // Read before another listener can restore the previous controlled value.
          // React also sends onChange for this input. Only handle a standalone change here.
          onInputCapture={(e) => enter({ target: e.currentTarget })}
          onChange={(e) => {
            if (e.nativeEvent.type === 'change') enter(e);
          }}
          onBlur={n.left}
          onKeyDown={(e) => {
            if (e.key === 'Enter') ref.current?.blur();
          }}
        />
        {count ? (
          <button
            type="button"
            className="f-unit"
            aria-label={`Counted in ${unit === '$' ? 'dollars' : unit}. Count in ${count.to === '$' ? 'dollars' : count.to}`}
            onClick={(e) => {
              e.preventDefault();
              tick(4);
              count.turn();
            }}
          >
            {unit}
            <Sign of="between" />
          </button>
        ) : share && means?.includes(unit) ? null : (
          <em>{unit}</em>
        )}
      </label>
      <WhichNumber value={share ? '' : text} pick={set} unit={unit} />
      <div className="f-chips">
        {shares.map(([w, v]) => (
          <button
            key={w}
            type="button"
            aria-pressed={fills === undefined ? share === v : fills === w}
            aria-label={`${w}, ${label.toLowerCase()}`}
            aria-disabled={unread || undefined}
            onClick={() => {
              if (unread) return;
              tick(4);
              begun();
              pick(v, w);
              if (fills === undefined) set('');
              ref.current?.blur();
            }}
          >
            {w}
          </button>
        ))}
      </div>
    </>
  );
}
/** `near`: the chips are distances from a price that moves, so the chosen one stays marked while it does. */
export const Chips = ({
  of,
  on,
  set,
  near,
  row,
}: {
  of: readonly (readonly [string, string])[];
  on: string;
  set(v: string): void;
  near?: boolean;
  /** Many of them: they keep their size and the row is pushed. */ row?: boolean;
}): JSX.Element => (
  <div className={`f-chips small${row ? ' row nodrag' : ''}`}>
    {of.map(([w, v]) => (
      <button
        key={w}
        type="button"
        aria-pressed={on === v || (!!near && !!Number(v) && !!Number(on) && Math.abs(Number(v) / Number(on) - 1) < 0.004)}
        onClick={() => {
          tick(4);
          set(v);
        }}
      >
        {w}
      </button>
    ))}
  </div>
);
export const Fact = ({ name, children, warn }: { name: ReactNode; children: ReactNode; warn?: boolean }): JSX.Element => (
  <div className={`fct${warn ? ' warn' : ''}`}>
    <span>{name}</span>
    <b>{children}</b>
  </div>
);
const Say = ({ of }: { of: { words: string; weight: string } | undefined }): JSX.Element | null =>
  of ? <p className={`f-say${of.weight === 'stops' ? ' warn' : ''}`}>{plain(of.words)}</p> : null;
/** Something the order has or hasn't, in one line with the others of its kind. */
export const Tick = ({ on, set, children }: { on: boolean; set(on: boolean): void; children: ReactNode }): JSX.Element => (
  <label className="f-tick">
    <input
      type="checkbox"
      checked={on}
      onChange={(e) => {
        tick(4);
        set(e.target.checked);
      }}
    />
    {children}
  </label>
);
/** The button to the review, at the bottom of the sheet: the sheet ends above the keyboard, so it is always in sight. The keyboard goes away with it, and the review has the whole screen. */
export function GoBar({
  off,
  press,
  begins,
  tries,
  children,
  note,
  answer,
  beside,
  step,
  mode,
  hold,
}: {
  off: boolean;
  press(): void;
  /** The finger is down on it: what the next page asks can go out now. */ begins?: () => void;
  /** It was pressed while it is off. */ tries?: (() => void) | undefined;
  children: ReactNode;
  step?: Step | undefined;
  /** A switch for the whole page, in the line over the button. */ mode?: ReactNode;
  /** Held instead of pressed: it stands where the button would. */ hold?: ReactNode;
  note?: ReactNode;
  /** What the amount means, right over the button while the keyboard hides the rest. */ answer?: ReactNode;
  /** What this order puts in danger, and the size that is safe: it never scrolls away under this bar (#18811). */ beside?: ReactNode;
}): JSX.Element {
  const types = useTyping(),
    says = types && answer ? <b>{answer}</b> : note,
    go = useMeant(
      step?.words ?? '',
      !step && off,
      () => {
        (document.activeElement as HTMLElement | null)?.blur();
        if (step) void step.start();
        else press();
      },
      false,
      tries,
    );
  return (
    <div className="f-go">
      {beside}
      {says || mode ? (
        <div className={`f-note${mode && !types ? ' switched' : ''}`}>
          <span>{says}</span>
          {types ? null : mode}
        </div>
      ) : null}
      {/* A press can already have picked its target before pointerdown (#17918). Retire that button when its job changes. */}
      {(!step && hold) || (
        <button
          key={step?.words ?? ''}
          type="button"
          className="go"
          {...go}
          onPointerDown={(e) => {
            e.preventDefault();
            go.onPointerDown();
            if (begins && !step && !go['aria-disabled'] && e.isPrimary) begins();
          }}
        >
          {step ? step.words : children}
        </button>
      )}
    </div>
  );
}
/** The prices worth waiting for, by how far they are. */
const betters = (mark: Dec | null | undefined, m: Market | null, down: boolean): readonly (readonly [string, string])[] =>
  [0.01, 0.02, 0.03, 0.05].map((x) => [`${down ? '−' : '+'}${Math.round(x * 100)}%`, away(mark, m, x, down)] as const);
/** A price as far from now as `share`, on the market's own steps. */
const away = (mark: Dec | null | undefined, m: Market | null, share: number, down: boolean): Dec =>
  mark && m ? toStep(mul(mark, String(1 + (down ? -share : share)), 'half-up'), m.priceStep(mark), 'half-up') : '';
const far = (price: Dec | null, mark: Dec | null | undefined): string =>
  price && mark && !isZero(mark) ? pct(sub(div(price, mark, 'half-up'), '1'), 1) : '–';

/** A stop or a target as a price that can be typed; the chart and the distances under it belong to the one that was touched. Left empty, it goes back to what was offered. */
export function End({
  name,
  what = `${name}, a price`,
  on,
  pick,
  text,
  value,
  far: way,
  set,
  mark,
}: {
  name: string;
  what?: string;
  on: boolean;
  pick(): void;
  text: string | null;
  value: string;
  far: string;
  set(t: string | null): void;
  mark: Dec | null | undefined;
}): JSX.Element {
  const n = useTyped(text === null || text === 'none' ? value : text, set, { near: mark }),
    stays = useWhole(n.value);
  return (
    <label className={`f-end${on ? ' on' : ''}`} onPointerDown={pick}>
      <span>
        {name}
        <small>{value ? way : ''}</small>
      </span>
      <input
        value={n.value}
        placeholder="none"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label={what}
        onFocus={(e) => {
          pick();
          whole.onFocus(e);
          stays(e.currentTarget);
        }}
        onChange={n.onChange}
        onBlur={() => {
          n.left();
          if (text === '') set(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
/**
 * A price that already stands there is replaced by what is typed. Without this the finger lands somewhere in it, and 57,000 becomes 5,700,058.
 * An iPhone puts its cursor a moment after the click, so all of it stays chosen until something is typed or touched again; the second touch puts
 * the cursor where it is wanted.
 */
const whole = {
  onFocus: (e: FocusEvent<HTMLInputElement>): void => {
    const el = e.currentTarget,
      all = (): void => {
        if (el.value && document.activeElement === el && el.selectionStart === el.selectionEnd) el.select();
      },
      done = (): void => {
        clearTimeout(late);
        document.removeEventListener('selectionchange', all, true);
        el.removeEventListener('beforeinput', done);
        el.removeEventListener('pointerdown', done);
      },
      late = setTimeout(done, 700);
    document.addEventListener('selectionchange', all, true);
    el.addEventListener('beforeinput', done);
    el.addEventListener('pointerdown', done);
    all();
  },
};
/** Now, or once the price is there. The price that is offered is a little better than the one of now. */
type When = 'now' | 'at' | 'stop entry';
function Whens({
  on,
  turn,
  price,
  set,
  mark,
  drag,
  pick,
  breaks = false,
}: {
  on: When;
  turn(k: When): void;
  price: string;
  set(t: string | null): void;
  mark: Dec | null | undefined;
  drag?: boolean;
  pick?(): void;
  /** The exchange can hold an order until the price breaks through. */ breaks?: boolean;
}): JSX.Element {
  return (
    <div className="f-when">
      <div className="f-tabs">
        {([['now', 'Market'], ['at', 'Limit'], ...(breaks ? ([['stop entry', 'Stop entry']] as const) : [])] as const).map(([k, w]) => (
          <button key={k} type="button" aria-pressed={on === k} onClick={() => turn(k)}>
            {w}
          </button>
        ))}
      </div>
      {on !== 'now' ? (
        <End
          name={on === 'stop entry' ? 'Trigger price' : 'Limit price'}
          on={!!drag}
          pick={() => pick?.()}
          text={price}
          value={price}
          far={far(good(price), mark)}
          set={set}
          mark={mark}
        />
      ) : null}
    </div>
  );
}
const WAITS = 'It waits until the price is there. Nothing is traded before that.';
/** Under an order with a price of its own: whether that price still has to come, or is here already. */
const Waiting = ({ side, limit, quote }: { side: Side; limit: Dec; quote: Quote | null | undefined }): JSX.Element | null => {
  const now = tradesNow(side, limit, quote);
  return now === null ? null : now ? (
    <p className="f-say warn">The market is already at this price, so it trades at once.</p>
  ) : (
    <p className="f-say">{WAITS}</p>
  );
};
// ---------------------------------------------------------------- long and short
export function TradeForm({ page, at }: { page: Extract<Page, { k: 'trade' }>; at: number }): JSX.Element {
  const plug = usePlug(),
    { on } = usePro(plug);
  return on ? <ProForm page={page} at={at} /> : <Calm page={page} at={at} />;
}
function Calm({ page, at }: ProProps): JSX.Element {
  const back = useBackAgain(usePlug(), page);
  return <TradeFields key={back.nth} page={page} at={at} back={back} />;
}
function TradeFields({ page, at, back }: { page: Extract<Page, { k: 'trade' }>; at: number; back: BackAgain }): JSX.Element {
  const was = back.was?.typed;
  const { id, market, side } = page,
    plug = usePlug(),
    a = useAsset(id),
    markets = useLive(plug.markets),
    m = known(markets)?.find((one) => one.id === market) ?? null,
    open = useOpens(),
    account = useKnown(plug.account),
    access = needsAccount(useKnown(plug.who)),
    standing = useLive(plug.positions),
    positions = known(standing),
    saved = useLive(marginStore(plug)),
    options = useLive(ticketOptions(plug)),
    setting = useLive(plug.setting?.(market) ?? NOT_YET),
    billsFeed = useLive(plug.bills ?? NO_BILLS_FEED),
    bills = billsFeed.is === 'known' ? billsFeed.value : undefined,
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    safeSettingFeed = useLive(safeOn && plug.safeMoney ? plug.safeMoney.setting : NO_SAFE_SETTING_FEED),
    safeSetting = safeSettingFeed.is === 'known' ? safeSettingFeed.value : undefined,
    hasBills = bills?.some((b) => !b.locked) ?? false,
    hasSafeTarget = Boolean(safeOn && safeSetting?.target && cmp(safeSetting.target, '0') > 0),
    safeOrBillsUnread =
      (Boolean(plug.bills) && billsFeed.is !== 'known') || (safeOn && Boolean(plug.safeMoney) && safeSettingFeed.is !== 'known'),
    quote = useLive(plug.quote(market)),
    mark = known(quote)?.mark,
    marks = useMarks(a);
  useKnown(plug.previewChanges);
  useKnown(hasBills || hasSafeTarget ? plug.money?.places : undefined);
  useKnown(hasBills || hasSafeTarget ? plug.money?.gaps : undefined);
  const most = m?.maxLeverage || 1,
    up = side === 'long',
    [pulled, pull] = useState(was?.lever ?? (page.lever ? String(page.lever) : '')),
    preference = useLossUnit(plug, 'phone', m?.kind === 'perp'),
    [chosen, count] = useState<Basis | null>(
      was ? was.by : page.risk !== undefined ? 'risk' : page.amount !== undefined || page.stop !== undefined ? 'worth' : null,
    ),
    by = chosen === 'risk' && preference.enabled ? 'loss' : (chosen ?? (preference.preferred === 'loss' ? 'loss' : 'worth'));
  const stranger = useStranger(plug, preference.first),
    begins = useBegins(preference.first, chosen !== null);
  /** A sentence says dollars, and so does an amount that was kept without a word of what it counts. Null: nobody chose. */
  const [chosenCoins, countCoins] = useState<boolean | null>(
      was && (was.text || was.coins) ? !!was.coins : page.amount === undefined ? null : false,
    ),
    coins = by === 'worth' && (chosenCoins ?? preference.preferred === 'base'),
    [post, postOnly] = useState(was?.post ?? false);
  const [opened, expand] = useState<boolean | null>(null);
  const body = useRef<HTMLDivElement>(null);
  function changeStop() {
    expand(true);
    requestAnimationFrame(() => {
      const input = body.current?.querySelector<HTMLInputElement>(
        ['Stop loss, a price', 'Stop, a price'].map((name) => `[aria-label="${name}"], [data-en="${name}"]`).join(),
      );
      input?.focus();
      input?.select();
    });
  }
  const manyTargets = useKnown(plug.manyTargets) === true;
  const stopEntries = useKnown(plug.stopEntries) === true;
  const [chosenKind, when] = useState<When>(was?.kind ?? (page.when ? 'stop entry' : page.at ? 'at' : 'now')),
    [wanted, wait] = useState(was?.wanted ?? page.when ?? page.at ?? ''),
    /** The price that was proposed there, as long as nobody typed another. Null: none yet, and the form waits for a price to propose one. */
    [proposedAt, proposeAt] = useState<string | null>(null),
    limit = chosenKind === 'at' ? good(wanted) : null;
  const { same, against, text, set, amount, share, pick, worth, part, blocked, previous } = useTradeAmount(
      market,
      side,
      was?.text ?? page.amount ?? '',
      limit,
      m?.sizeStep,
      page.risk,
      was?.share,
      coins,
    ),
    less = !!against,
    /** A stop entry opens or adds. While the other side is open this form only makes that one smaller. */
    kind = less && chosenKind === 'stop entry' ? 'now' : chosenKind,
    breaks = kind === 'stop entry' ? good(wanted) : null,
    /** The price it waits for, either way. */ waitsFor = limit ?? breaks,
    from = limit && mark ? startsAt(side, limit, known(quote)) : (breaks ?? mark),
    usual = useSmallerNext(plug, m?.quote ?? '', account?.equity, m?.kind === 'perp' && !less),
    /** Money left trading: their usual size made smaller, to press. Under a loss it would be another kind of amount. */
    smaller = usual.smaller && m && cmp(usual.smaller.next, leastOf(m)) >= 0 ? usual.smaller : null,
    byLoss = by === 'loss' && !against,
    /** The first order asks what it buys. Its stop and what that loses stand in one sentence, and the rest behind Details. */
    asksWorth = begins && by === 'worth' && !coins && !less && !same,
    /** What came along from a sentence or an unsent order is never hidden. */
    came = !!(
      page.at ||
      page.when ||
      page.stop ||
      page.target ||
      (page.lever && page.lever !== 1) ||
      (was && (was.kind !== 'now' || was.stop || was.target || was.targets.length || was.spread || (was.lever && was.lever !== '1')))
    ),
    picked = readMargin(saved.is === 'known' ? saved.value?.[market] : undefined),
    terms =
      m &&
      ticketTerms(
        m,
        same ?? undefined,
        picked,
        options.is === 'known' ? options.value?.leverage : LOSS_LEVERAGE,
        setting.is === 'known' ? setting.value : null,
        pulled ? { leverage: pulled } : {},
      ),
    lever = terms?.leverage ?? LOSS_LEVERAGE,
    mode = terms?.marginMode,
    waiting =
      standing.is === 'unknown'
        ? 'Your open trades can’t be read right now.'
        : standing.is === 'old'
          ? 'Your open trades aren’t up to date. Check again in a moment.'
          : standing.is === 'loading'
            ? 'Checking your open trades.'
            : less || same
              ? null
              : markets.is !== 'known' || !m || m.maxLeverage === null || m.unread?.includes('maxLeverage')
                ? 'Checking the market rules.'
                : saved.is !== 'known' || options.is !== 'known'
                  ? 'Checking your trade settings.'
                  : plug.setting && !mode
                    ? 'Checking the margin mode.'
                    : null,
    byRisk = (by === 'risk' || byLoss) && !against,
    free = useFreeIn(account, m, same, lever, side, mode);
  const canSpread = !!plug.spreads && plug.replayAt === undefined && m?.kind === 'perp' && kind === 'now' && !against && !plug.borrowed;
  // Its book, for what an order now would pay, whichever way the amount is counted: without Pro nobody else here reads it, and then no slippage is known.
  // It also keeps this market in front: without that nobody reads its day, which the stop is worked out from.
  useLive(byLoss || canSpread ? plug.book(market) : NOT_YET);
  // A close ending elsewhere must not put the default risk back on the button.
  useEffect(() => {
    if (less) count('worth');
  }, [less]);
  const [schedule, scheduleTo] = useState<import('../../plug').SpreadTerms | null>(was?.spread ?? null);
  const spread = canSpread && !byRisk ? schedule : null;
  const [typed, put] = useState<string | null>(was ? was.stop : (page.stop ?? null)),
    /** The stop that was offered for a loss, and the price of the order it was worked out for. Nobody typed it, so it counts for that price alone. */
    [kept, keep] = useState<{ stop: string; at: Dec | null } | null>(null),
    stop = typed ?? (kept?.at === waitsFor ? kept.stop : null),
    [target, aim] = useState<string | null>(was ? was.target : (page.target ?? null)),
    [edit, turn] = useState<'price' | 'stop' | 'target'>('stop'),
    targets = useTargets({
      offered: !spread && manyTargets && !against && kind !== 'stop entry',
      side,
      from,
      step: (x) => m?.priceStep(x) ?? '1',
      one: aim,
      ...(was && { first: was.targets }),
    }),
    /** The one sentence says an order at the market with a stop. Whatever else stands in the order keeps the whole form open. */
    more = asksWorth && (kind !== 'now' || !!target || targets.fields.length > 0 || !!spread || (!!pulled && pulled !== '1')),
    details = more || (opened ?? (asksWorth && came)),
    simple = (byLoss || asksWorth) && !details,
    /** Where the price starts: a little better than now, or a little past it where it has to break through. */
    first = (k: When): string => (k === 'stop entry' ? away(mark, m, 0.01, !up) : away(mark, m, 0.02, up)),
    propose = (k: When): void => {
      const price = first(k);
      proposeAt(price || null);
      wait(price);
    },
    whenTo = (k: When): void => {
      when(k);
      if (k !== 'now') {
        if (kind !== k) {
          propose(k);
          if (k === 'stop entry') targets.clear();
        }
        turn('price');
      } else if (edit === 'price') turn('stop');
    };
  // The price it waits for was only proposed the last time, and that one is old.
  const proposes = was && was.kind !== 'now' && was.wanted === null && wanted === '' && proposedAt === null && !!mark && !!m;
  const proposeNow = useEffectEvent(() => propose(kind));
  useEffect(() => {
    if (proposes) proposeNow();
  }, [proposes]);
  const typedNow: PhoneTyped = {
      text,
      share,
      ...(coins && { coins }),
      ...(post && { post }),
      // What an amount counts can change by itself, so the one that stands here keeps what it meant.
      by: text || share ? by : chosen,
      kind: chosenKind,
      wanted: wanted === '' || wanted === proposedAt ? null : wanted,
      lever: pulled,
      stop: typed,
      target,
      targets: targets.fields,
      spread: schedule,
    },
    typedKey = JSON.stringify(typedNow),
    wrote = useRef(typedKey);
  const keepTyped = useEffectEvent(() => {
    if (typedKey === wrote.current) return;
    wrote.current = typedKey;
    // Against an open trade the amount is a part of that one, and another day it may be another trade.
    if (!against) back.keep(typedNow);
  });
  useEffect(() => keepTyped(), [typedKey]);
  // A loss that was typed decides the size, so there the usual distance stays.
  const inDollars = amount && coins ? (waitsFor || mark ? mul(amount, waitsFor ?? mark!, 'floor') : null) : amount;
  const adds = byRisk ? null : (inDollars ?? (share && free ? mul(mul(free, share, 'floor'), lever, 'floor') : null)),
    weighs = { value: adds && same ? add(same.value, adds) : adds, equity: account?.equity },
    offered = stopAway(STOP_DISTANCE, weighs),
    offer = useKept([up, m?.id, !!mark, waitsFor, offered], () => (from && m ? ticketStop(m, from, side, offered) : null)),
    automatic = byLoss && m ? lossStop(m, quote.is === 'known' ? quote.value : undefined, from, side, lever) : null,
    stopAt: Dec | 'none' | null =
      less || stop === 'none'
        ? 'none'
        : stop === null
          ? (stopFor(same?.stop?.trigger, side, waitsFor) ?? (byLoss ? automatic : offer))
          : good(stop),
    targetAt =
      spread || less
        ? null
        : targets.draft
          ? targets.draft.target === 'none'
            ? null
            : targets.draft.target
          : target === 'none'
            ? null
            : target === null
              ? (same?.target?.trigger ?? null)
              : good(target),
    /** Something stands there that is no price: nothing else is put in its place. */ unread = less
      ? null
      : stop !== 'none' && typedNumber(stop ?? '') === null
        ? 'stop'
        : spread
          ? null
          : targets.fields.length > 0
            ? targets.fields.some((one) => !good(one.at) || !good(one.percent))
              ? 'target'
              : null
            : target !== 'none' && typedNumber(target ?? '') === null
              ? 'target'
              : null;
  // Dragged, a line never crosses the price: there it would fire at once.
  const side_ = (p: Dec, below: boolean, than = from): Dec => {
    const edge = away(than, m, 0.002, below);
    return edge && (below ? cmp(p, edge) > 0 : cmp(p, edge) < 0) ? edge : p;
  };
  // As a share of what they trade with. Nothing typed and nothing picked is the first of them, as it was where they came from.
  const part_ = byRisk ? (share ?? (!byLoss && text === '' ? FIRST_RISK : null)) : null,
    risk = byRisk ? (part_ ? riskOf(account, part_) : amount) : null,
    /** What that share of the account is in dollars: a first loss is chosen by what it costs, not worked out from a percentage. */
    lossIs = (of: Dec): string | null => {
      const sum = riskOf(account, of);
      return sum && cash(sum);
    };
  const firsts = asksWorth ? firstAmounts(free, stranger) : [];
  const size: Size | null = byRisk
    ? risk
      ? { in: 'risk', amount: risk }
      : null
    : amount
      ? { in: coins ? 'base' : 'quote', amount }
      : share
        ? { in: 'free', amount: share }
        : null;
  const rests = kind === 'at';
  const how = limit ? { kind: 'limit' as const, price: limit } : { kind: 'market' as const };
  const proposed: Draft | null =
    blocked || (kind !== 'now' && !waitsFor) || (byLoss && (!preference.enabled || stopAt === 'none'))
      ? null
      : less
        ? part
          ? { do: 'close', market, share: part, ...how, ...(rests && post ? { lasts: 'maker only' as const } : {}) }
          : null
        : size && stopAt && !unread
          ? {
              do: 'open',
              market,
              side,
              size,
              ...how,
              ...(breaks ? { when: breaks } : {}),
              ...(rests && post ? { lasts: 'maker only' as const } : {}),
              ...(waiting ? {} : { leverage: lever }),
              ...(!waiting && mode && !same ? { marginMode: mode } : {}),
              ...(spread ? { spread, cover: 'no' as const } : {}),
              stop: stopAt,
              target: targetAt ?? 'none',
              ...(spread ? {} : targets.draft),
            }
          : null;
  // Let a visitor see the estimate and open the wallet. Only current terms can warm up or open an order review.
  const preview = proposed ? plug.preview(proposed) : null,
    draft = waiting || access ? null : proposed,
    v: Preview | null = waiting && !access ? null : preview,
    slips = useSlips(canSpread && !spread ? v : null),
    sums = shownOpenSums(v),
    hidden = useSyncExternalStore(veil.watch, veil.on),
    trouble = useTrouble(v?.problems, !less),
    wallet = useStep('wallet'),
    door = useDoor(),
    anew = useDoor(true),
    /** All that holds a stranger back in their first order is that they have no account: it says what the order does, and its button makes one. */
    signsUp = stranger && asksWorth && access !== null,
    asked = useStepOf(waiting || access ? preview?.problems.find((p) => p.field === 'account' && p.weight === 'stops') : trouble),
    /** Without an amount nothing is previewed, and the sheet still says what is missing: its button does that. */
    asks = signsUp ? anew : (asked ?? (access ? (door ?? wallet) : undefined)),
    ready = !!draft && trouble?.weight !== 'stops',
    hasContext = (positions?.some((p) => p.market !== market) ?? false) || hasBills || hasSafeTarget || safeOrBillsUnread,
    sizingPx = waitsFor ?? (side === 'long' ? (v?.worst ?? v?.price ?? from ?? null) : (v?.price ?? from ?? null)),
    impactNotice =
      !less && !blocked && !unread && trouble?.weight !== 'stops'
        ? impactLine(v?.impact, {
            base: a?.symbol ?? '',
            price: sizingPx,
            sizeStep: m?.sizeStep ?? null,
            hasContext,
            sized: Boolean(draft?.do === 'open' && v?.size),
            availableAfter: sums.freeAfter,
            exactAfterFree: v?.after?.free ?? null,
          })
        : null,
    /** Why it can't go to the review. It stands at the button, where it is in sight. */ stuck =
      (signsUp ? null : access) ??
      blocked ??
      // Nothing waits for the exchange while nobody has said an amount.
      (byLoss && text === '' && !share ? (account && free ? `${LOSS_EMPTY} ${youCanUse(account, free)}.` : LOSS_EMPTY) : null) ??
      (signsUp ? null : waiting) ??
      (byLoss && text !== '' && !risk ? 'Enter a loss above zero.' : null) ??
      (byLoss && risk && kind === 'at' && !limit ? 'Enter a limit price above zero.' : null) ??
      (kind === 'stop entry' && !breaks ? 'Set the price it waits for, above zero.' : null) ??
      (byLoss && risk && stop === null && !stopAt ? NO_RANGE : null) ??
      (unread ? `This ${unread} can’t be read as a price.` : trouble?.weight === 'stops' && !signsUp ? plain(trouble.words) : null);
  const loss = reviewStop(proposed, v).makes ?? (signsUp ? (v?.bare?.stop ?? null) : null);
  const lossLine =
    (byLoss || asksWorth) && (!trouble || signsUp) && m && v?.size && loss && stopAt ? (
      <LossLine
        side={side}
        size={many(v.size, 8)}
        coin={m.base}
        at={priced(m, stopAt)}
        cost={cash(noLess(abs(loss)))}
        before={!!v.bare?.stop}
        edit={changeStop}
      />
    ) : null;
  const firstLine = !asksWorth
    ? null
    : (lossLine ??
      (!stopAt || stopAt === 'none' || !m ? null : signsUp ? (
        `${stopCap(side)} ${priced(m, stopAt)}. It closes the trade by itself there.`
      ) : !amount && !share ? (
        <>
          {stopCap(side)} {priced(m, stopAt)}. {youCanUse(account, free)}.
        </>
      ) : null));
  const lines = useMemo<readonly Mark[]>(
    () => [
      ...marks.filter((x) => x.kind !== 'stop' && x.kind !== 'target'),
      ...(stopAt && stopAt !== 'none'
        ? [{ price: stopAt, word: stopCap(side), kind: edit === 'stop' ? ('new' as const) : ('stop' as const) }]
        : []),
      ...targets.fields.flatMap(({ at }) =>
        at !== targetAt && good(at) ? [{ price: at, word: 'Take profit', kind: 'target' as const }] : [],
      ),
      ...(targetAt ? [{ price: targetAt, word: 'Take profit', kind: edit === 'target' ? ('new' as const) : ('target' as const) }] : []),
      // Only the price that is being set has a handle: the finger moves that one, wherever it is put.
      ...(waitsFor
        ? [
            {
              price: waitsFor,
              word: breaks ? (up ? 'Buy above' : 'Sell below') : up ? 'Buy here' : 'Sell here',
              kind: edit === 'price' ? ('new' as const) : up ? ('buy' as const) : ('sell' as const),
            },
          ]
        : []),
    ],
    [marks, stopAt, targetAt, targets.fields, edit, waitsFor, breaks, up, side],
  );
  const s = losesAt(proposed, v),
    t = winsAt(v),
    /** Without a stop: the least it costs where the exchange closes it. Where no price does that, a long can still fall to nothing. */
    end = stopAt === 'none' ? atItsEnd(v, side) : null,
    all = stopAt === 'none' && up && v?.noLiquidationAfter ? v.value : null,
    often = useOften(a?.name ?? a?.symbol ?? id, market, side, from, stopAt === 'none' ? null : stopAt),
    // Changing the amount's unit must not change the leverage or replace the stop it was sized against.
    keepLossTerms = () => {
      if (!byLoss || waiting) return;
      pull(lever);
      if (typed === null && stopAt) keep({ stop: stopAt, at: waitsFor });
    },
    turnTo = (to: Basis): void => {
      if (to === by) return;
      tick(4);
      expand(false);
      keepLossTerms();
      if (to !== 'worth') scheduleTo(null);
      count(to);
      preference.remember(to === 'worth' ? (chosenCoins ? 'base' : 'quote') : to);
      pick(null);
      set('');
      // What it may lose is counted to its stop, so there has to be one.
      if (to !== 'worth' && stop === 'none') put(null);
    };
  /** The same order counted the other way, in the figures the engine has for it. A share stays a share. */
  const turnCoins = (): void => {
    const to = !coins;
    // All of an open trade stays all of it: its worth in whole cents would leave a crumb open.
    if (text && part === '1') {
      pick('1');
      set('');
    } else if (text) set((to ? v?.size : v?.value && noBetter(v.value)) ?? '');
    countCoins(to);
    if (preference.enabled) count('worth');
    preference.remember(to ? 'base' : 'quote');
  };
  return (
    <>
      <div ref={body} className="sh-body" data-loss={byLoss || asksWorth ? (simple ? 'simple' : 'details') : undefined}>
        <Top
          face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
          name={`${up ? (begins ? 'Buy' : 'Long') : 'Short'} ${a?.name ?? id}`}
          sub={[
            less
              ? part === '1'
                ? `This closes your ${against!.side}`
                : `Your ${against!.side} gets smaller`
              : same
                ? `You add to your ${side}`
                : up
                  ? 'You earn when it rises'
                  : 'You earn when it falls',
            placeOf(plug, a, market),
          ]
            .filter(Boolean)
            .join(', ')}
          market={market}
        />
        {back.was && (
          <p className="f-say f-unsent">
            Unsent order from {at_(back.was.at)}
            <button type="button" className="f-cut" onClick={back.again}>
              Start again
            </button>
          </p>
        )}
        {/* The stop it counts to stands here from the first look: without it the amounts below read as what is bought. */}
        {byLoss && (
          <div className="lossQuestion">
            Loss at the {stopNoun(side)}
            {m && stopAt && stopAt !== 'none' ? `, ${priced(m, stopAt)}` : null}
          </div>
        )}
        {asksWorth && <div className="lossQuestion">{firstQuestion(side)}</div>}
        {asksWorth ? <NotOwned side={side} of={a} name={id} /> : null}
        <Amount
          label={byLoss ? LOSS_QUESTION : byRisk ? `Loss at the ${stopNoun(side)}` : coins ? 'Size' : 'Worth'}
          unit={coins ? (m?.base ?? '') : '$'}
          {...(m && !byRisk && !(asksWorth && simple) ? { count: { to: coins ? '$' : m.base, turn: turnCoins } } : {})}
          have={coins && free && (waitsFor ?? mark) ? div(mul(free, lever, 'floor'), waitsFor ?? mark!, 'floor') : null}
          text={text}
          set={(value) => {
            if (preference.enabled) count(by);
            countCoins(coins);
            set(value);
          }}
          share={part_ ?? share}
          pick={pick}
          {...(asksWorth && firsts.length
            ? {
                shares: firsts,
                fills: firsts.find(([, x]) => x === text)?.[0] ?? null,
                pick: (x: string | null, word?: string) => {
                  pick(null);
                  if (word && x) set(x);
                },
              }
            : {})}
          {...(against || (asksWorth && simple) ? {} : { tabs: <By on={by} turn={turnTo} offer={preference.enabled} coins={coins} /> })}
          {...(byRisk
            ? {
                shares: byLoss
                  ? LOSS_SHARES.map(([word, x]) => [lossIs(x) ?? word, x] as const)
                  : RISKS.map((x) => [pct(x, 1, false).replace('.0%', '%'), x] as const),
              }
            : {})}
          {...(against
            ? {
                shares: REDUCTIONS,
              }
            : {})}
          means={byRisk ? (risk ? cash(risk) : null) : coins ? (v?.size ? many(v.size) : null) : v?.value ? cash(v.value) : null}
          wrong={trouble?.field === 'size' && trouble.weight === 'stops' ? plain(trouble.words) : null}
        />
        {by === 'worth' && !coins && !asksWorth && usual.place && (
          <SmallerLine
            of={smaller}
            on={!!smaller && !!amount && cmp(amount, smaller.next) === 0}
            chips="f-chips"
            press={(next) => {
              tick(4);
              if (preference.enabled) count(by);
              countCoins(false);
              pick(null);
              set(next);
            }}
          />
        )}
        {(byLoss || asksWorth) && !more && (
          <button type="button" className="lossDetails" aria-expanded={details} onClick={() => expand(!details)}>
            Details
          </button>
        )}
        {canSpread && m && (!simple || slips !== null) && (
          <SpreadField
            market={m}
            mark={mark ?? null}
            size={v?.size ?? null}
            value={spread}
            slips={slips}
            change={(terms) => {
              if (terms && byRisk) {
                keepLossTerms();
                if (!byLoss && stopAt) put(stopAt);
                count('worth');
                countCoins(false);
                pick(null);
                set(spreadBudget(side, v));
              }
              scheduleTo(terms);
              if (terms) turn('stop');
            }}
            protectedFills={stopAt !== 'none'}
          />
        )}
        <Whens
          on={kind}
          turn={whenTo}
          price={wanted}
          set={(t) => (t === null ? propose(kind) : wait(t))}
          mark={mark}
          breaks={(stopEntries || kind === 'stop entry') && !less && m?.kind === 'perp'}
          drag={edit === 'price'}
          pick={() => turn('price')}
        />
        {rests ? (
          <div className="f-ticks">
            <Tick on={post} set={postOnly}>
              Post only
            </Tick>
          </div>
        ) : null}
        {less ? (
          <p className="f-say">
            {previous} a {against.side} worth {cash(worth)}
            {limit ? ' at that price' : ''}. {part === '1' ? 'This closes all of it.' : part ? 'This closes part of it.' : null}
          </p>
        ) : (
          <>
            <div className="f-row">
              <span>
                Leverage
                <ManualMark page="leverage" what="leverage" />
                {mode && !waiting ? (
                  <>
                    <br />
                    {mode}
                  </>
                ) : null}
              </span>
              <Chips
                of={[...new Set([1, 2, 3, 5, 10, 20, 40, Number(lever)])]
                  .filter((x) => x <= most)
                  .sort((a, b) => a - b)
                  .map((x) => [`${x}×`, String(x)] as const)}
                on={waiting && !signsUp ? '' : lever}
                set={pull}
              />
            </div>
            <>
              <div className="f-ends">
                <End
                  name={stopCap(side)}
                  on={edit === 'stop'}
                  pick={() => turn('stop')}
                  text={stop}
                  value={stopAt === 'none' ? '' : (stopAt ?? '')}
                  far={far(stopAt === 'none' ? null : stopAt, from)}
                  set={put}
                  mark={mark}
                />
                {!spread && (
                  <End
                    name="Take profit"
                    on={edit === 'target'}
                    pick={() => turn('target')}
                    text={targets.fields.length > 0 ? targetAt : target}
                    value={targetAt ?? ''}
                    far={far(targetAt, from)}
                    set={(t) => (targets.fields.length === 0 ? aim(t) : t !== null ? targets.pull(t) : undefined)}
                    mark={mark}
                  />
                )}
              </div>
              {!spread && targets.fields.length > 0 ? (
                <TargetList targets={targets} near={mark} parts={v?.targets} here={() => turn('target')} />
              ) : null}
              {!spread && <MoreTargets targets={targets} at={targetAt} />}
              <div className="f-chart">
                <Finger
                  m={m}
                  marks={lines}
                  drag={(p) =>
                    edit === 'price'
                      ? wait(side_(p, kind === 'stop entry' ? !up : up, mark))
                      : edit === 'stop'
                        ? put(side_(p, up))
                        : targets.fields.length > 0
                          ? targets.pull(side_(p, !up))
                          : aim(side_(p, !up))
                  }
                  says={
                    edit === 'price' ? (
                      <>{far(waitsFor, mark)} from now</>
                    ) : edit === 'stop' ? (
                      byRisk && v?.size ? (
                        <>
                          <b>
                            {many(v.size, 5)} {a?.symbol}
                          </b>
                          {often ? ` · ${often.hits} of ${often.of} days` : ''}
                        </>
                      ) : s ? (
                        <>
                          if it fires <b className={tone(s)}>{makes(s)}</b>
                        </>
                      ) : (
                        <>
                          {far(stopAt === 'none' ? null : stopAt, from)} from {waitsFor ? 'there' : 'now'}
                        </>
                      )
                    ) : t ? (
                      <>
                        at take profit <b className={tone(t)}>{makes(t)}</b>
                      </>
                    ) : (
                      <>
                        {far(targetAt, from)} from {waitsFor ? 'there' : 'now'}
                      </>
                    )
                  }
                >
                  <PhoneCandles market={market} m={m} span="1D" marks={lines} height={byRisk ? 190 : 150} drag={GRIP} />
                </Finger>
              </div>
              {edit === 'price' ? (
                <Chips of={betters(mark, m, kind === 'stop entry' ? !up : up)} on={wanted} set={wait} near />
              ) : edit === 'stop' ? (
                <Chips
                  of={[
                    ...stopsAway(weighs, 4).map((x) => [percent(x), away(from, m, Number(x), up)] as const),
                    ...(same?.stop || byRisk ? [] : [['None', 'none'] as const]),
                  ]}
                  on={byLoss && stopAt && isDec(stopAt) ? decimalText(stopAt) : (stopAt ?? '')}
                  set={put}
                  near={!byLoss}
                />
              ) : targets.fields.length > 0 ? null : (
                <Chips
                  of={[
                    ['5%', away(from, m, 0.05, !up)],
                    ['10%', away(from, m, 0.1, !up)],
                    ['20%', away(from, m, 0.2, !up)],
                    ...(same?.target ? [] : [['None', 'none'] as const]),
                  ]}
                  on={targetAt ?? 'none'}
                  set={aim}
                  near
                />
              )}
              {often && edit === 'stop' && !(asksWorth && simple) ? <p className="f-say">{often.words}</p> : null}
            </>
          </>
        )}
        <div className="facts">
          {less ? (
            <Fact name="It brings, fees included">
              {v?.earns ? <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span> : '–'}
            </Fact>
          ) : (
            <>
              <Fact
                name={
                  stopAt !== 'none'
                    ? `If the ${stopNoun(side)} fires, ${far(stopAt, from)}`
                    : end
                      ? `Without a ${stopNoun(side)}, at its liquidation`
                      : `Without a ${stopNoun(side)}`
                }
                warn={stopAt === 'none'}
              >
                {stopAt === 'none' ? (
                  end ? (
                    `${makes(end)} or more`
                  ) : all ? (
                    `all of ${cash(all)} can go`
                  ) : (
                    'all of it can go'
                  )
                ) : s ? (
                  <span className={tone(s)}>{makes(s)}</span>
                ) : (
                  '–'
                )}
              </Fact>
              <Fact
                name={
                  targets.fields.length > 0 ? 'At all take profits' : targetAt ? `At take profit, ${far(targetAt, from)}` : 'Take profit'
                }
              >
                {targetAt ? t ? <span className={tone(t)}>{makes(t)}</span> : '–' : <span className="old">none</span>}
              </Fact>
            </>
          )}
          <Fact name="Size">{v?.size ? `${many(v.size)} ${a?.symbol ?? ''} · ${cash(v.value)}` : '–'}</Fact>
          <Fact name={same ? 'Liquidation of all of it' : 'Liquidation'}>
            {v?.noLiquidationAfter ? 'No price reaches it' : v?.liquidation.after ? priced(m, v.liquidation.after) : '–'}
          </Fact>
        </div>
        {asksWorth ? <Opened signsUp={signsUp} free={trouble ? null : free} /> : null}
        {signsUp ? <StartsWith /> : <Say of={stuck || (less && !limit) ? undefined : trouble} />}
        {breaks && !trouble ? <p className="f-say">{goesItself(up)}</p> : null}
        {limit && !trouble ? <Waiting side={side} limit={limit} quote={known(quote)} /> : null}
        <OrderNote market={market} held={same ?? against} />
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready}
        step={asks}
        press={() => draft && ready && open({ k: 'sure', draft, ...(by === 'worth' && smaller ? { beside: smaller.next } : {}) }, at)}
        begins={() => beginReview(plug, draft)}
        tries={draft ? () => plug.tried?.(draft) : undefined}
        mode={plug.mode === 'watching' ? undefined : <ProSwitch />}
        beside={
          impactNotice ? (
            <>
              {/* What it does stands first, then what that puts in danger. */}
              {lossLine ? <p className="f-say impact">{lossLine}</p> : null}
              <p className={`f-say impact${impactNotice.warn ? '' : ' unknown'}`} role="status">
                {impactNotice.parts.map((part, idx) => {
                  const line = hidden ? cover(part.text) : part.text;
                  return part.red ? (
                    <span key={idx} className="f-mark">
                      {line}
                    </span>
                  ) : (
                    line
                  );
                })}
                {impactNotice.cutLabel && impactNotice.safeQuote && cmp(impactNotice.safeQuote, '0') > 0 ? (
                  <button
                    type="button"
                    className="f-cut"
                    onClick={() => {
                      tick(4);
                      keepLossTerms();
                      count('worth');
                      countCoins(false);
                      pick(null);
                      set(impactNotice.safeQuote!);
                    }}
                  >
                    {hidden ? cover(impactNotice.cutLabel) : impactNotice.cutLabel}
                  </button>
                ) : null}
              </p>
            </>
          ) : null
        }
        note={
          stuck ? (
            <span className="warn">{stuck}</span>
          ) : byLoss && impactNotice ? null : byLoss ? (
            <span className="lossSummary">{lossLine}</span>
          ) : firstLine ? (
            <span className="lossSummary">{firstLine}</span>
          ) : (
            <>{youCanUse(account, free)}</>
          )
        }
        answer={
          stuck ? (
            stuck
          ) : byLoss && impactNotice ? null : byLoss ? (
            <span className="lossSummary">{lossLine}</span>
          ) : firstLine ? (
            <span className="lossSummary">{firstLine}</span>
          ) : !v ? null : less ? (
            v.earns ? (
              <>
                It brings <i className={tone(v.earns.amount)}>{makes(v.earns.amount)}</i>
              </>
            ) : null
          ) : (
            <>
              {stopAt === 'none' ? (
                end ? (
                  `Without a ${stopNoun(side)} ${makes(end)} or more at its liquidation`
                ) : all ? (
                  `Without a ${stopNoun(side)} all of ${cash(all)} can go`
                ) : null
              ) : s ? (
                <>
                  If the {stopNoun(side)} fires <i className={tone(s)}>{makes(s)}</i>
                </>
              ) : null}
              {t ? (
                <>
                  {stopAt === 'none' || s ? ', at' : 'At'} take profit <i className={tone(t)}>{makes(t)}</i>
                </>
              ) : null}
            </>
          )
        }
      >
        <Fresh market={market}>Review</Fresh>
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- buy and sell to own
export function SwapForm({
  id,
  way,
  amount,
  first,
  at,
  from: place,
}: {
  id: string;
  way: 'buy' | 'sell';
  /** What a sentence said of it: dollars to pay, or coins to sell. */ amount?: string;
  /** The price it waits for, when a sentence said one. */ first?: Dec;
  at: number;
  /** Where it is sold from, when he has it in both places. */ from?: ReactNode;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    open = useOpens(),
    account = useKnown(plug.account),
    positions = useKnown(plug.positions),
    billsFeed = useLive(plug.bills ?? NO_BILLS_FEED),
    bills = billsFeed.is === 'known' ? billsFeed.value : undefined,
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    safeSettingFeed = useLive(safeOn && plug.safeMoney ? plug.safeMoney.setting : NO_SAFE_SETTING_FEED),
    safeSetting = safeSettingFeed.is === 'known' ? safeSettingFeed.value : undefined,
    hasBills = bills?.some((b) => !b.locked) ?? false,
    hasSafeTarget = Boolean(safeOn && safeSetting?.target && cmp(safeSetting.target, '0') > 0),
    safeOrBillsUnread =
      (Boolean(plug.bills) && billsFeed.is !== 'known') || (safeOn && Boolean(plug.safeMoney) && safeSettingFeed.is !== 'known'),
    buys = way === 'buy',
    [text, set] = useState(amount ?? ''),
    [share, pick] = useState<string | null>(null);
  useKnown(plug.previewChanges);
  useKnown(hasBills || hasSafeTarget ? plug.money?.places : undefined);
  useKnown(hasBills || hasSafeTarget ? plug.money?.gaps : undefined);
  const { free: here, all: lies, words: balance } = useSaleBalance(plug, a?.symbol);
  useEffect(() => (a?.own ? plug.book(a.own).watch(() => {}) : undefined), [plug, a?.own]);
  const base = buys ? buysWith(account) : here,
    n = good(text);
  const give: Dec | 'all' | null =
    share && !buys && here === null
      ? null
      : share === '1'
        ? 'all'
        : share && base
          ? buys
            ? noBetter(mul(base, share, 'floor'))
            : mul(base, share, 'floor')
          : n;
  const m = useMarket(a?.own),
    mark = known(useLive(a?.own ? plug.quote(a.own) : NEVER))?.mark,
    [kind, when] = useState<When>(first ? 'at' : 'now'),
    [wanted, wait] = useState(first ?? ''),
    limit = kind === 'at' ? good(wanted) : null,
    better = (): string => away(mark, m, 0.02, buys);
  const ask =
    a && give && (give === 'all' || cmp(give, '0') > 0) && !(kind === 'at' && !limit)
      ? { from: buys ? 'USDC' : a.symbol, to: buys ? a.symbol : 'USDC', give, ...(limit ? { at: limit } : {}) }
      : null;
  const s = ask && plug.daily ? plug.daily.swap(ask) : null,
    hidden = useSyncExternalStore(veil.watch, veil.on),
    swapPreview = s?.draft ? plug.preview(s.draft) : null,
    trouble = useTrouble(s?.problems, buys),
    asks = useStepOf(trouble),
    ready = !!s?.draft && trouble?.weight !== 'stops',
    hasContext = (positions?.some((p) => p.market !== a?.own) ?? false) || hasBills || hasSafeTarget || safeOrBillsUnread,
    swapSizingPx = limit ?? (buys ? (swapPreview?.worst ?? swapPreview?.price ?? mark ?? null) : (swapPreview?.price ?? mark ?? null)),
    swapSums = shownOpenSums(swapPreview),
    impactNotice =
      trouble?.weight !== 'stops'
        ? impactLine(swapPreview?.impact, {
            base: a?.symbol ?? '',
            price: swapSizingPx,
            sizeStep: m?.sizeStep ?? null,
            unit: buys ? 'usd' : 'coin',
            hasContext,
            sized: Boolean(s?.draft?.do === 'open' && swapPreview?.size),
            availableAfter: swapSums.freeAfter,
            exactAfterFree: swapPreview?.after?.free ?? null,
          })
        : null;
  const sum = (x: { asset: string; amount: Dec } | null | undefined): string =>
    !x ? '–' : x.asset === 'USDC' ? cash(x.amount) : `${many(x.amount, 8)} ${x.asset}`;
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Face of={a?.symbol ?? id} />}
          name={`${buys ? 'Buy' : 'Sell'} ${a?.name ?? id}`}
          sub={buys ? 'It is yours, kept in trading' : 'You get dollars in trading'}
          market={a?.own ?? null}
        />
        {place}
        <Amount
          label={buys ? 'You pay' : 'You sell'}
          unit={buys ? '$' : (a?.symbol ?? '')}
          text={text}
          set={set}
          share={share}
          pick={pick}
          shares={
            buys
              ? SHARES
              : [
                  ['25%', '0.25'],
                  ['50%', '0.5'],
                  ['75%', '0.75'],
                  ['All', '1'],
                ]
          }
          means={s?.gives ? sum(s.gives) : null}
          wrong={trouble?.weight === 'stops' ? plain(trouble.words) : null}
          have={buys ? null : lies}
          unread={!buys && here === null}
        />
        <Whens
          on={kind}
          turn={(k) => {
            when(k);
            if (k === 'at' && kind !== 'at') wait(better());
          }}
          price={wanted}
          set={(t) => wait(t ?? better())}
          mark={mark}
        />
        {kind === 'at' ? <Chips of={betters(mark, m, buys)} on={wanted} set={wait} near /> : null}
        <div className="facts">
          <Fact name={limit ? 'You get' : 'You get about'}>
            <b>{sum(s?.gets)}</b>
          </Fact>
          <Fact name={limit ? 'Price of one' : 'Price of one, on average'}>{s?.price ? priced(m, s.price) : '–'}</Fact>
          <Fact name={buys ? 'You pay at most' : 'You get at least'}>{s?.worst ? (buys ? costs(s.worst) : gets(s.worst)) : '–'}</Fact>
          <Fact name="All it costs, fees included">{s?.cost ? costs(s.cost) : '–'}</Fact>
        </div>
        <Say of={trouble} />
        {limit && !trouble ? <p className="f-say">{WAITS}</p> : null}
        {buys ? <WithStop a={a} go={(to) => open(to, at)} /> : null}
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready}
        step={asks}
        press={() => s?.draft && open({ k: 'sure', draft: s.draft }, at)}
        begins={() => beginReview(plug, s?.draft)}
        beside={
          impactNotice ? (
            <p className={`f-say impact${impactNotice.warn ? '' : ' unknown'}`} role="status">
              {impactNotice.parts.map((part, idx) => {
                const line = hidden ? cover(part.text) : part.text;
                return part.red ? (
                  <span key={idx} className="f-mark">
                    {line}
                  </span>
                ) : (
                  line
                );
              })}
              {impactNotice.cutLabel && (buys ? impactNotice.safeQuote : impactNotice.safeBase) ? (
                <button
                  type="button"
                  className="f-cut"
                  onClick={() => {
                    tick(4);
                    pick(null);
                    const nextVal = buys ? impactNotice.safeQuote : impactNotice.safeBase;
                    if (nextVal && cmp(nextVal, '0') > 0) set(nextVal);
                  }}
                >
                  {hidden ? cover(impactNotice.cutLabel) : impactNotice.cutLabel}
                </button>
              ) : null}
            </p>
          ) : null
        }
        note={buys ? <>{youCanUse(account, buysWith(account))}</> : balance}
        answer={
          trouble?.weight === 'stops' ? plain(trouble.words) : s?.gets ? <>{`You get ${limit ? '' : 'about '}${sum(s.gets)}`}</> : null
        }
      >
        <Fresh market={a?.own}>Review</Fresh>
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- selling a coin he owns
/**
 * A coin is sold where it lies: from the wallet the dollars land in the wallet, from trading they stay in trading. Who has it in both places picks.
 * What was sold to the last piece keeps its form until he goes on, so the page never turns into another one under the receipt.
 */
export function SellForm({ id, at }: { id: string; at: number }): JSX.Element {
  const plug = usePlug(),
    sym = useAsset(id)?.symbol ?? id,
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.asset === sym && cmp(h.amount, '0') > 0);
  const wallet = !!plug.money?.sale && mine.some((h) => h.where === 'wallet'),
    trading = mine.some((h) => h.where === 'trading'),
    was = useRef(wallet);
  if (wallet) was.current = true;
  const [from, take] = useState<'wallet' | 'trading' | null>(null),
    where = from ?? (was.current ? 'wallet' : 'trading');
  const pick =
    was.current && trading ? (
      <div className="f-tabs">
        {(
          [
            ['wallet', 'From your wallet'],
            ['trading', 'From trading'],
          ] as const
        ).map(([k, w]) => (
          <button key={k} type="button" aria-pressed={where === k} onClick={() => take(k)}>
            {w}
          </button>
        ))}
      </div>
    ) : null;
  return where === 'wallet' && plug.money?.sale ? (
    <WalletSale id={id} at={at} pick={pick} />
  ) : (
    <SwapForm id={id} way="sell" at={at} from={pick} />
  );
}
function WalletSale({ id, at, pick }: { id: string; at: number; pick: ReactNode }): JSX.Element {
  const plug = usePlug(),
    sale = plug.money!.sale!,
    a = useAsset(id),
    sym = a?.symbol ?? id,
    open = useOpens(),
    m = useMarket(a?.main),
    [text, set] = useState(''),
    [share, choose] = useState<string | null>(null);
  useLive(plug.holdings);
  useLive(a?.main ? plug.quote(a.main) : NEVER);
  const all = sale.look({ asset: sym, amount: 'all' }),
    cut = (x: Dec): Dec => x.replace(/(\.\d{8})\d+$/, '$1');
  const amount: Dec | 'all' | null = share === '1' ? 'all' : share ? cut(mul(all.have, share, 'floor')) : good(text);
  const ask: SaleAsk | null = amount && (amount === 'all' || cmp(amount, '0') > 0) ? { asset: sym, amount } : null,
    s = ask ? sale.look(ask) : null,
    ready = !!s && !s.problem;
  return (
    <>
      <div className="sh-body">
        <Top face={<Face of={sym} />} name={`Sell ${a?.name ?? sym}`} sub="The dollars land in your wallet" market={a?.main ?? null} />
        {pick}
        <Amount
          label="You sell"
          unit={sym}
          text={text}
          set={set}
          share={share}
          pick={choose}
          shares={[
            ['25%', '0.25'],
            ['50%', '0.5'],
            ['75%', '0.75'],
            ['All', '1'],
          ]}
          means={s?.amount ? many(s.amount, 8) : null}
          wrong={s?.problem ? plain(s.problem) : null}
          have={all.have}
        />
        <div className="facts">
          <Fact name="You get about">{s?.gets ? <b>{gets(s.gets)}</b> : '–'}</Fact>
          <Fact name="You keep">
            {s?.left ? (Number(s.left) ? `${many(s.left, 8)} ${sym}` : 'nothing of it') : `${many(all.have, 8)} ${sym}`}
          </Fact>
          <Fact name="Price of one">{s?.price ? priced(m, s.price) : all.price ? priced(m, all.price) : '–'}</Fact>
          <Fact name="Fee">{s?.fee ? costs(s.fee) : '–'}</Fact>
          <Fact name="Dollars in your wallet">{s?.dollars ? `${cash(s.dollars.before)} → ${cash(s.dollars.after)}` : '–'}</Fact>
        </div>
        <Say of={s?.problem ? { words: s.problem, weight: 'stops' } : undefined} />
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready}
        press={() => ask && ready && open({ k: 'suresell', ask }, at)}
        note={
          <>
            You have {many(all.have, 8)} {sym} in your wallet
          </>
        }
        answer={s?.problem ? plain(s.problem) : s?.gets ? <>You get about {gets(s.gets)}</> : null}
      >
        <Fresh market={a?.main}>Review</Fresh>
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- a stop or a target on an open trade
export function ExitForm({
  id,
  market,
  what,
  first,
  at,
}: {
  id: string;
  market: MarketId;
  what: 'stop' | 'target';
  first?: Dec;
  at: number;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    open = useOpens(),
    p = useHeld(market),
    dangers = useKnown(plug.dangers),
    account = useKnown(plug.account),
    mark = known(useLive(plug.quote(market)))?.mark,
    all = useMarks(a);
  const stops = what === 'stop',
    up = p?.side !== 'short',
    down = stops === up;
  const weighs = { value: p?.coin ? null : p?.value, equity: account?.equity, room: p?.room },
    offer = useKept([stops, m?.id, !!mark, !!p, !!account], () =>
      mark && m ? away(mark, m, stops ? Number(stopAway('0.05', weighs)) : 0.1, down) : '',
    );
  const manyTargets = useKnown(plug.manyTargets) === true,
    trails = useKnown(plug.trails) === true,
    follows = useTrail({
      offered: trails && stops && !!p && !p.coin,
      side: p?.side,
      stop: p?.stop,
      stands: exitChange(p, 'stop', null).part ? null : p?.stop?.trigger,
      mark,
      step: (x) => m?.priceStep(x) ?? '1',
      pulled: first,
    }),
    { trail } = follows;
  const [text, set] = useState<string | null>(null),
    standing = useMemo(
      () => (stops || p?.coin ? undefined : standingFields(standingAims(p?.size ?? '0', p?.guards))),
      [stops, p?.coin, p?.size, p?.guards],
    ),
    targets = useTargets({
      offered: manyTargets && !stops && !!p && !p.coin,
      side: p?.side ?? 'long',
      from: p?.entry,
      step: (x) => m?.priceStep(x) ?? '1',
      first: standing,
      one: set,
    }),
    several = targets.draft,
    value = trail ? trail.away : (text ?? first ?? p?.[what]?.trigger ?? offer),
    price = trail ? follows.at : several ? (several.target === 'none' ? null : several.target) : good(value),
    typed = useTyped(value, trail ? (x) => follows.away(x) : set, trail ? undefined : { near: mark });
  const was = exitChange(p, what, price, text !== null || !!first || follows.changed),
    { now, part, split } = was,
    changed = trail
      ? follows.changed || !!part
      : several || standing
        ? JSON.stringify(targets.fields) !== JSON.stringify(standing ?? [])
        : was.changed || (follows.changed && !!price),
    action = changed ? 'Review' : trail ? `Your ${stopNoun(p?.side)} follows like this` : standing ? 'Take-profit orders' : was.action,
    /** Its stops stand at several prices, and nobody named another one yet. */ stays = !!split && !changed && !!price,
    /** They follow by distances of their own, so neither one price nor one distance says how they stand. */ mixed =
      stays && !trail && split.some((g) => g.trail);
  const draft: Draft | null = trail
      ? follows.draft(market)
      : several
        ? p && targets.fields.every((one) => good(one.at) && good(one.percent))
          ? { do: 'protect', market, stop: 'keep', ...several }
          : null
        : stays
          ? asItStands(market)
          : price && p
            ? endAt(p, what, price)
            : null,
    v = draft ? plug.preview(draft) : null,
    /** The engine counts targets that stand already and says so: here the button says it. */
    trouble =
      stays || (standing && v?.targets && JSON.stringify(targets.fields) === JSON.stringify(standing)) ? undefined : worst(v?.problems);
  const ready = !!draft && changed && trouble?.weight !== 'stops',
    brings = p ? endMakes(p, what, v) : null,
    ahead = p ? endAhead(p, what, v) : null,
    past = p && !p.coin ? sinceAt(v, what) : null,
    none = useNoneInTrading(a?.symbol ?? id),
    it = p?.coin ? `your ${a?.symbol ?? id}` : 'this trade',
    reached = several ? 'Est. PnL at all take profits' : 'Est. PnL at take profit';
  const lines = useMemo<readonly Mark[]>(() => {
    const moves = { moves: !!now },
      // Of several each speaks for itself: one that stands never reads as new because another is edited.
      nearest = targets.fields.find((one) => one.at === price),
      each = (stops && splitStops({ side: p?.side, stop: p?.stop, guards: p?.guards })) || [];
    return [
      ...all.filter((x) => x.kind !== what || x.of !== market),
      ...each.flatMap((g) => (g.trigger === price ? [] : [{ price: g.trigger, word: stopCap(p?.side), kind: 'stop' as const }])),
      ...targets.fields.flatMap((one) =>
        one.at !== price && good(one.at)
          ? [{ price: one.at, word: onLine(what, holds(standing, one) ? null : moves, null, false), kind: 'target' as const }]
          : [],
      ),
      ...(price
        ? [
            {
              price,
              word:
                each.length && !changed
                  ? `First ${stopNoun(p?.side)}`
                  : onLine(what, (nearest ? !holds(standing, nearest) : changed) ? moves : null, null, false, p?.coin ? 'coin' : p?.side),
              kind: 'new' as const,
            },
          ]
        : []),
    ];
  }, [all, targets.fields, standing, price, what, stops, market, changed, now, p?.coin, p?.side, p?.stop, p?.guards]);
  if (!p)
    return m?.kind === 'spot' ? (
      <div className="sh-body">
        <Top face={<Face of={a?.symbol ?? id} />} name={a?.name ?? id} sub="" />
        <Why what="What you own" of={[plug.owned ?? plug.holdings]} none={none} />
      </div>
    ) : (
      <div className="sh-body">
        <Top face={<Face of={a?.symbol ?? id} />} name={a?.name ?? id} sub={known(plug.positions.read()) ? 'This trade is closed' : ''} />
        <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
      </div>
    );
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
          name={
            stops
              ? p.stop
                ? stopAction(true, p.coin ? 'coin' : p.side)
                : p.fired
                  ? `${a?.symbol ?? id}: ${stopNoun(p.coin ? 'coin' : p.side)} fired`
                  : p.read === 'known'
                    ? `${p.coin ? 'Your ' : ''}${a?.symbol ?? id} has no ${stopNoun(p.coin ? 'coin' : p.side)}`
                    : `${stopCap(p.coin ? 'coin' : p.side)} of ${a?.symbol ?? id}`
              : p.target
                ? several || standing
                  ? 'Edit take profits'
                  : 'Move take profit'
                : p.read === 'known'
                  ? 'Set take profit'
                  : `Take profit · ${a?.symbol ?? id}`
          }
          sub={
            p.coin
              ? `${many(p.size, 6)} ${a?.symbol ?? id} you own`
              : [`${stops ? (a?.symbol ?? id) : (a?.name ?? id)} ${p.side} ${p.leverage}×`, placeOf(plug, a, market)]
                  .filter(Boolean)
                  .join(' ')
          }
          market={market}
        />
        {stops ? (
          <div className="f-kind">
            {stopFormLabel(p.coin ? 'coin' : p.side)}
            <ManualMark page="stop-loss" what="a stop loss" />
          </div>
        ) : null}
        {follows.offered ? (
          <div className="f-when">
            <div className="f-tabs">
              {TRAIL_WAYS.map(([way, words]) => (
                <button
                  key={way}
                  type="button"
                  aria-pressed={(way === 'follows') === !!trail && !mixed}
                  onClick={() => {
                    follows.follow(way === 'follows');
                    if (mixed && way === 'price') set(first ?? p.stop!.trigger);
                  }}
                >
                  {words}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {several ? (
          <TargetList targets={targets} near={mark} parts={v?.targets} on={{ standing }} />
        ) : (
          <label className={`f-amount${trouble?.weight === 'stops' ? ' wrong' : ''}`}>
            <span>{trail ? trailLabel(p.side) : stays ? `First of ${split.length} stop losses` : endLabel(what, up, !p.coin)}</span>
            <input
              value={typed.value}
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              {...whole}
              onChange={typed.onChange}
              onBlur={typed.left}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <em>{trail?.by === 'percent' ? '%' : '$'}</em>
          </label>
        )}
        <MoreTargets targets={targets} at={good(value)} />
        {several ? null : (
          <Chips
            of={
              trail
                ? TRAILS.map((x) => [`${x}%`, x] as const)
                : (stops ? stopsAway(weighs) : [0.05, 0.1, 0.15, 0.25]).map((x) => [percent(x), away(mark, m, Number(x), down)] as const)
            }
            on={trail?.by === 'price' || (stays && !trail) ? '' : value}
            set={trail ? (x) => follows.away(x, 'percent') : set}
            near
          />
        )}
        <div className="f-chart">
          <Finger
            m={m}
            marks={lines}
            drag={(x) => {
              const edge = away(mark, m, 0.002, down);
              const to = edge && (down ? cmp(x, edge) > 0 : cmp(x, edge) < 0) ? edge : x;
              if (trail) follows.pull(to);
              else if (several) targets.pull(to);
              else set(to);
            }}
            says={
              brings ? (
                <>
                  {ahead ? 'from now' : stops ? 'if it fires' : 'at take profit'} <b className={tone(brings)}>{makes(brings)}</b>
                </>
              ) : (
                <>{far(price, mark)} from now</>
              )
            }
          >
            <PhoneCandles market={market} m={m} span="1D" marks={lines} height={190} drag={GRIP} />
          </Finger>
        </div>
        <div className="facts">
          {trail && changed && price ? <Fact name="It begins at">{priced(m, price)}</Fact> : null}
          {trail ? <Fact name="It follows">{trailBehind(trail, p.side, (x) => priced(m, x))}</Fact> : null}
          {/* One that can't be set makes nothing: why stands below, and at the button. */}
          {brings || trouble?.weight !== 'stops' ? (
            <Fact name={ahead ? aheadSays(brings) : stops ? `If it fires, ${it} makes` : reached}>
              {brings ? <span className={tone(brings)}>{makes(brings)}</span> : '–'}
            </Fact>
          ) : null}
          {past ? (
            <Fact name={STOP_SAYS.since}>
              <span className={tone(past)}>{makes(past)}</span>
            </Fact>
          ) : null}
          {p.coin && v?.arrives ? <Fact name="You get about, after fees">{cash(v.arrives.amount)}</Fact> : null}
          <Fact name={`From the ${p.coin ? '' : 'mark '}price now`}>{far(price, mark)}</Fact>
          {split?.map((g, i) => (
            <Fact key={g.orderId} name={`${stopCap(p.side)} ${i + 1} of ${split.length}${changed ? ' until now' : ''}`}>
              {splitSays(
                g,
                a?.symbol ?? id,
                (x) => many(x, 8),
                (x) => priced(m, x),
              )}
            </Fact>
          ))}
          {now && trail && !changed && !split ? <Fact name="It stands at">{priced(m, now)}</Fact> : null}
          {now && !split && !(trail && !changed) ? (
            <Fact
              name={
                stops
                  ? `Your ${stopNoun(p.coin ? 'coin' : p.side)} ${heldByUs(p) ? 'on our server, stays' : 'until now'}`
                  : standing
                    ? 'First take profit now'
                    : 'Take profit now'
              }
            >
              {priced(m, now)}
            </Fact>
          ) : null}
          {part ? (
            <Fact name={`${noStopStatus(p.coin ? 'coin' : p.side)} until now`} warn>
              {openPart(part, p.size, a?.symbol ?? id, many)}
            </Fact>
          ) : null}
          {stops && !p.stop ? (
            p.fired ? (
              <Fact name={`${stopCap(p.coin ? 'coin' : p.side)} fired`} warn>
                {stillGoes({ side: p.side, fired: p.fired }, a?.symbol ?? id, (x) => many(x, 8))}
              </Fact>
            ) : isWithout({ stop: p.stop, fired: p.fired, guardsRead: p.read }) ? (
              <Fact name="Without one" warn>
                {withoutOne(dangers, { market, value: p.value, coin: p.coin })}
              </Fact>
            ) : (
              <Fact name={`Its ${stopNoun(p.coin ? 'coin' : p.side)} now`}>can’t be read, it may have one</Fact>
            )
          ) : null}
        </div>
        <Say of={trouble} />
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready}
        step={stepOf(trouble)}
        press={() => draft && ready && open({ k: 'sure', draft }, at)}
        begins={() => beginReview(plug, draft)}
        answer={
          trouble?.weight === 'stops' ? (
            plain(trouble.words)
          ) : brings ? (
            <>
              {ahead ? aheadSays(brings, true) : stops ? `If it fires, ${it} makes` : reached}{' '}
              <i className={tone(brings)}>{makes(brings)}</i>
            </>
          ) : null
        }
      >
        <Fresh market={market}>{action}</Fresh>
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- the money behind a trade
const farOf = (e: Ending | null): string => (e?.safe ? 'no price reaches it' : e?.far ? `${pct(e.far, 1, false)} away` : 'not known');
const WAYS = [
  ['Add margin', 'add'],
  ['Take out', 'take'],
] as const;
export function MarginForm({
  id,
  market,
  way,
  amount,
  at,
}: {
  id: string;
  market: MarketId;
  way?: Way;
  amount?: Dec;
  at: number;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    open = useOpens(),
    all = useMarks(a),
    f = useMarginForm(market, { way, amount }),
    { m, p, own, trouble, ends } = f,
    adds = f.way === 'add',
    then = ends.after ?? ends.now,
    line = then.at,
    /** Why Review is off. It stands over the button, where nothing scrolls it away (#21095). */
    stuck = trouble?.weight === 'stops' ? plain(trouble.words) : null,
    [touched, touch] = useState(!!amount);
  const lines = useMemo<readonly Mark[]>(
    () => [...all, ...(line ? [{ price: line, word: 'Liquidation', kind: 'new' as const }] : [])],
    [all, line],
  );
  const top = (name: string, sub: string): JSX.Element => (
    <Top face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />} name={name} sub={sub} market={p ? market : null} />
  );
  if (!p)
    return (
      <div className="sh-body">
        {top(a?.name ?? id, known(plug.positions.read()) ? 'This trade is closed' : '')}
        <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
      </div>
    );
  const sub = `${a?.name ?? id} ${p.side} ${p.leverage}×`;
  if (p.marginMode !== 'isolated')
    return (
      <>
        <div className="sh-body">
          {top('Its margin', sub)}
          <p className="f-say">
            This position uses cross margin. Your whole available balance already backs it. A deposit moves the liquidation price further
            away.
          </p>
          <div className="sh-end" />
        </div>
        <GoBar off={false} press={() => open({ k: 'add' }, at)}>
          Add money
        </GoBar>
      </>
    );
  return (
    <>
      <div className="sh-body">
        {top(adds ? 'Add margin' : 'Take margin out', sub)}
        <Chips of={WAYS} on={f.way} set={(w) => f.turn(w as Way)} />
        <Amount
          label={adds ? 'Put into this trade' : 'Take out of this trade'}
          unit="$"
          text={f.text}
          set={(t) => {
            touch(true);
            f.set(t);
          }}
          share={null}
          fills={f.picked}
          pick={(_, word) => {
            if (!word) return;
            touch(true);
            f.pick(word);
          }}
          shares={f.picks}
          wrong={touched ? stuck : null}
        />
        {f.picks.length ? <p className="f-say">How far away its liquidation then is</p> : null}
        <div className="f-chart">
          <Finger m={m} marks={lines} drag={f.drag} says={<>liquidation {farOf(then)}</>}>
            <PhoneCandles market={market} m={m} span="1D" marks={lines} height={190} drag={GRIP} />
          </Finger>
        </div>
        <div className="facts">
          <Fact name={ends.after ? 'Liquidation then' : 'Liquidation'}>
            {ends.after ? `${ends.now.safe ? 'No price' : priced(m, ends.now.at)} → ` : ''}
            {then.safe ? 'No price' : priced(m, then.at)}
          </Fact>
          {own ? (
            <>
              <Fact name="In this trade">
                {cash(own.before.margin)}
                {own.after ? ` → ${cash(own.after.margin)}` : ''}
              </Fact>
              <Fact name="Free to use">
                {gets(own.before.free)}
                {own.after ? ` → ${gets(own.after.free)}` : ''}
              </Fact>
              {adds ? null : <Fact name="Minimum margin">{costs(own.keeps)}</Fact>}
            </>
          ) : null}
        </div>
        <Say of={stuck ? undefined : trouble} />
        <div className="sh-end" />
      </div>
      <GoBar
        off={!f.ready}
        step={stepOf(trouble)}
        press={() => f.draft && f.ready && open({ k: 'sure', draft: f.draft }, at)}
        begins={() => beginReview(plug, f.draft)}
        note={
          stuck ? (
            <span className={trouble?.reading ? undefined : 'warn'} role="status">
              {stuck}
            </span>
          ) : own ? (
            <>
              {gets(own.most)} {adds ? 'is free' : 'can come out'}
            </>
          ) : undefined
        }
        answer={stuck ?? (ends.after ? <>Liquidation then {farOf(ends.after)}</> : null)}
      >
        Review
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- an alert
/** It trades nothing, so it is set with one press. What was set takes the place of the form: putting it away leads back to where the person began. */
export function AlertForm({
  id,
  market,
  first,
  since,
  at,
}: {
  id: string;
  market: MarketId;
  first?: Dec;
  /** A VWAP from this candle. */ since?: { t: number; step: string };
  at: number;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    open = useOpens(),
    mark = known(useLive(plug.quote(market)))?.mark,
    all = useMarks(a),
    bells = plug.daily?.alerts,
    k = useKnown(bells),
    name = a?.name ?? id;
  const offer = useRef('');
  if (!offer.current && mark && m) offer.current = away(mark, m, 0.05, false);
  const [text, set] = useState<string | null>(null),
    [note, write] = useState(''),
    [kind, choose] = useState(since ? 'more' : 'price'),
    /** What stands now: an alert, or an order that waits for the same. */
    [stood, told] = useState<{ title: string; words: string } | null>(null),
    [stands, stand] = useState<{ /** Null: it is still being saved. */ id: string | null; price: Dec; way: 'up' | 'down' } | null>(null),
    [no, refuse] = useState<string | null>(null),
    // Why an alert could not be taken away. It says nothing against the price in the form, so it never holds "Save alert" back.
    [stays, keep] = useState<string | null>(null),
    busy = useRef(false);
  const value = text ?? first ?? offer.current,
    price = good(value),
    put = (t: string): void => {
      set(t);
      refuse(null);
      keep(null);
    },
    typed = useTyped(value, put, { near: mark }),
    look = price ? bells?.look({ market, price, note: note.trim() || null }) : null,
    past = price ? bells?.would?.({ market, price }) : null,
    bad = no ?? look?.problem ?? null,
    door = useDoor(),
    ready = !!price && !bad && !!bells;
  const lines = useMemo<readonly Mark[]>(
      () => [...all, ...(price ? [{ price, word: 'Price alert', kind: 'new' as const }] : [])],
      [all, price],
    ),
    mine = (k?.list ?? []).filter((x) => a?.markets.includes(x.market) && hasPlace(x)),
    only = k?.watched === 'while open' ? 'It rings while this page is open.' : null,
    opened = useWhileOpen(plug);
  const go = (): void => {
    if (!ready || busy.current) return;
    busy.current = true;
    keep(null);
    // It has its place at once, and says itself that nobody watches it yet.
    if (look?.way) stand({ id: null, price: price!, way: look.way });
    bells!
      .make({ market, price: price!, note: note.trim() || null })
      .then(
        (r) => {
          if ('refused' in r) {
            stand(null);
            refuse(r.words);
            return;
          }
          did(plug, {
            words: `Alert on ${a?.symbol ?? id}`,
            undo: {
              words: `the alert on ${a?.symbol ?? id}`,
              do: {
                to: 'work',
                run: async () => {
                  const x = await bells!.remove(r.id);
                  return 'refused' in x
                    ? { to: 'told', words: x.words, good: false }
                    : { to: 'told', words: 'The alert is gone.', good: true };
                },
              },
            },
          });
          stand(r);
        },
        () => {
          stand(null);
          refuse('No response. Try again.');
        },
      )
      .finally(() => {
        busy.current = false;
      });
  };
  const takeAway = (which: string): void => {
    keep(null);
    void bells!.remove(which).then((r) => {
      if ('refused' in r) keep(r.words);
    });
  };
  const top = (title: string): JSX.Element => (
    <Top face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />} name={title} sub={name} market={market} />
  );
  if (stood)
    return (
      <>
        <div className="sh-body">
          {top(stood.title)}
          <p className="lead" role="status">
            {stood.words}
            {stood.title === ALERT_SET ? `${opened}.` : null}
          </p>
          {stood.title === ALERT_SET ? <TellInside plug={plug} market={market} /> : null}
          <div className="sh-end" />
        </div>
        <GoBar off={false} press={() => open(null, at - 1)}>
          Done
        </GoBar>
      </>
    );
  if (kind === 'more' && m)
    return (
      <div className="sh-body">
        {top('Alert condition')}
        <Chips of={KINDS} on={kind} set={choose} />
        <Condition
          plug={plug}
          market={m}
          {...(since ? { on: { id: 'avwap', p: [since.t, 1], step: since.step } } : {})}
          done={(x) => told({ title: ALERT_SET, words: `${name} · ${x.on ? goesSays(x.on, true) : `at ${priced(m, x.price)}`}` })}
          waits={(words) => told({ title: 'Your order waits', words })}
        />
        <div className="sh-end" />
      </div>
    );
  if (stands)
    return (
      <>
        <div className="sh-body">
          {top(stands.id === null ? 'Saving your alert' : ALERT_SET)}
          <p className="lead" role="status">
            {stands.id === null
              ? `${priced(m, stands.price)} · ${ALERT_SAVING}`
              : `${alertCondition(name, stands.way, priced(m, stands.price))}${opened}.`}
          </p>
          {only ? <p className="f-say">{only}</p> : null}
          {stands.id === null ? null : <TellInside plug={plug} market={market} />}
          <button
            type="button"
            className="f-link"
            disabled={stands.id === null}
            onClick={() => {
              if (stands.id !== null) takeAway(stands.id);
              stand(null);
            }}
          >
            <Sign of="shut" />
            Take it away
          </button>
          <div className="sh-end" />
        </div>
        <GoBar off={stands.id === null} press={() => open(null, at - 1)}>
          Done
        </GoBar>
      </>
    );
  return (
    <>
      <div className="sh-body">
        {top(PRICE_ALERT)}
        {m && bells && !door ? <Chips of={KINDS} on={kind} set={choose} /> : null}
        <label className={`f-amount${bad ? ' wrong' : ''}`}>
          <span>When it reaches</span>
          <input
            value={typed.value}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            {...whole}
            onChange={typed.onChange}
            onBlur={typed.left}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <em>$</em>
        </label>
        <Chips
          of={[-0.1, -0.05, -0.02, 0.02, 0.05, 0.1].map(
            (x) => [`${x < 0 ? '−' : '+'}${Math.abs(Math.round(x * 100))}%`, away(mark, m, Math.abs(x), x < 0)] as const,
          )}
          on={value}
          set={put}
          near
        />
        <div className="f-chart">
          <Finger m={m} marks={lines} span="1W" drag={put} says={<>{far(price, mark)} from now</>}>
            <PhoneCandles market={market} m={m} span="1W" marks={lines} height={170} drag={GRIP} />
          </Finger>
        </div>
        <label className="f-amount note">
          <span>Alert note</span>
          <input
            value={note}
            placeholder="Optional"
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        <div className="facts">
          <Fact name="From the price now">{far(price, mark)}</Fact>
          {past ? (
            <Fact name={`In the last ${past.days} days it would have rung`}>
              {!past.at.length ? 'never' : past.at.length === 1 ? 'once' : `${past.at.length} times`}
            </Fact>
          ) : null}
        </div>
        <Say of={bad ? { words: bad, weight: 'stops' } : undefined} />
        <Say of={stays ? { words: stays, weight: 'stops' } : undefined} />
        {mine.length ? (
          <>
            <p className="f-part">Your alerts on {name}</p>
            <div className="facts tells">
              {mine.map((x) => (
                <div key={x.id} className="fct">
                  <span>
                    {x.on ? followsName(x.on) : priced(m, x.price)}
                    {alertSubtext(x) ? <small role={isOpen(x) ? 'status' : undefined}>{alertSubtext(x)}</small> : null}
                  </span>
                  <b>{x.on ? '' : <Away id={x.market} to={x.price} />}</b>
                  <button
                    type="button"
                    aria-label="Take this alert away"
                    disabled={x.state === 'leaving' || x.fresh}
                    onClick={() => takeAway(x.id)}
                  >
                    <Sign of="shut" />
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : null}
        <div className="sh-end" />
      </div>
      <GoBar off={!ready} press={go} step={door} note={door ? 'Sign in first. An alert is kept with your account.' : only}>
        {SAVE_ALERT}
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- closing all or a part
export function CloseForm({ id, market, share: first, at }: { id: string; market: MarketId; share?: string; at: number }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    open = useOpens(),
    p = (useKnown(plug.positions) ?? []).find((x) => x.market === market),
    [share, pick] = useState<string | null>(first ?? '1'),
    [text, set] = useState(''),
    [kind, when] = useState<When>('now'),
    [wanted, wait] = useState(''),
    [post, postOnly] = useState(false),
    quote = useLive(plug.quote(market)),
    mark = known(quote)?.mark,
    limit = kind === 'at' ? good(wanted) : null,
    /** A long closes higher, a short lower. */ down = p?.side === 'short',
    better = (): string => away(mark, m, 0.02, down);
  useEffect(() => plug.book(market).watch(() => {}), [plug, market]);
  // What was typed is closed to its last digit: a share that is rounded down would leave a crumb of it open.
  const typed = share ? null : good(text),
    /** More than is open: the figures below are those of all of it, and it waits until somebody says so. */
    over = !!typed && !!p && cmp(typed, p.size) > 0,
    /** The field only turns red: why stands right over the button that is off. */
    tooMuch = over ? `Your position is only ${many(p.size, 8)} ${a?.symbol ?? ''}` : null,
    part: Dec | null = share ?? (typed && p ? min(div(typed, p.size, 'ceil'), '1') : null);
  const how =
    kind === 'now'
      ? { kind: 'market' as const }
      : limit
        ? { kind: 'limit' as const, price: limit, ...(post ? { lasts: 'maker only' as const } : {}) }
        : null;
  const draft: Draft | null = part && p && how && cmp(part, '0') > 0 ? { do: 'close', market, share: part, ...how } : null,
    v = draft ? plug.preview(draft) : null,
    trouble = worst(v?.problems as readonly Problem[] | undefined),
    ready = !!draft && !over && trouble?.weight !== 'stops';
  if (!p)
    return (
      <div className="sh-body">
        <Top face={<Face of={a?.symbol ?? id} />} name={a?.name ?? id} sub={known(plug.positions.read()) ? 'This trade is closed' : ''} />
        <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
      </div>
    );
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
          name={`Close ${a?.symbol ?? id} ${p.side}`}
          sub={[`${many(p.size)} ${a?.symbol ?? ''} open, ${p.leverage}×`, placeOf(plug, a, market)].filter(Boolean).join(' ')}
          market={market}
        />
        <Amount
          label="Close"
          unit={a?.symbol ?? ''}
          text={text}
          set={set}
          share={share}
          pick={pick}
          shares={[
            ['25%', '0.25'],
            ['50%', '0.5'],
            ['75%', '0.75'],
            ['All', '1'],
          ]}
          means={v?.size ? many(v.size) : null}
          wrong={tooMuch ?? (trouble?.weight === 'stops' && trouble.field === 'size' ? plain(trouble.words) : null)}
          have={p.size}
        />
        <Slider
          label="How much of the trade"
          at={part ? toPixel(part) * 100 : 0}
          set={(to) => {
            set('');
            pick(div(String(to), '100', 'floor'));
          }}
        />
        <Whens
          on={kind}
          turn={(k) => {
            when(k);
            if (k === 'at' && kind !== 'at') wait(better());
          }}
          price={wanted}
          set={(t) => wait(t ?? better())}
          mark={mark}
        />
        {kind === 'at' ? <Chips of={betters(mark, m, down)} on={wanted} set={wait} near /> : null}
        {kind === 'at' ? (
          <div className="f-ticks">
            <Tick on={post} set={postOnly}>
              Post only
            </Tick>
          </div>
        ) : null}
        <div className="facts">
          <Fact name="It closes">
            {v?.size
              ? cmp(v.size, p.size) < 0
                ? `${many(v.size, 8)} of ${many(p.size, 8)} ${a?.symbol ?? ''}`
                : `all ${many(p.size, 8)} ${a?.symbol ?? ''}`
              : '–'}
          </Fact>
          <Fact name="It brings, fees included">
            {v?.earns ? <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span> : '–'}
          </Fact>
          {kind === 'now' ? <Fact name="Est. fill">{v?.price ? priced(m, v.price) : '–'}</Fact> : null}
          <Fact name="Worth">{v?.value ? cash(v.value) : '–'}</Fact>
          {/* Until a limit fills, nothing is left over and nothing is free. */}
          {kind === 'now' && v?.exits?.stop ? (
            <Fact name={`What is left, at its stop ${priced(m, v.exits.stop)}${aheadAt(v, 'stop') ? ', from now' : ''}`}>
              {atStop(v) ? <span className={tone(atStop(v))}>{makes(atStop(v))}</span> : '–'}
            </Fact>
          ) : null}
          {kind === 'now' ? <Fact name="Free to use after">{v ? gets(v.after.free) : '–'}</Fact> : null}
        </div>
        <Say of={trouble} />
        {limit && !trouble ? <Waiting side={down ? 'long' : 'short'} limit={limit} quote={known(quote)} /> : null}
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready}
        step={stepOf(trouble)}
        press={() => draft && ready && open({ k: 'sure', draft }, at)}
        begins={() => beginReview(plug, draft)}
        note={
          tooMuch ? (
            <span className="warn" role="status">
              {tooMuch}
            </span>
          ) : undefined
        }
        answer={
          tooMuch ? (
            tooMuch
          ) : trouble?.weight === 'stops' ? (
            plain(trouble.words)
          ) : v?.earns ? (
            <>
              It brings <i className={tone(v.earns.amount)}>{makes(v.earns.amount)}</i>
            </>
          ) : null
        }
      >
        Review
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- money
const PLACE: Record<Where, string> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};
const END: Record<Where, string> = {
  trading: 'Trading',
  wallet: 'Wallet',
  spending: 'Spending',
  savings: 'Savings',
  protected: 'Protected',
  ideas: 'Ideas and copies',
  orders: 'For orders',
};
function MoneyFacts({
  v,
  usd,
  asset,
  from,
  to,
}: {
  v: MoneyPreview | null;
  usd: boolean;
  asset: string;
  from: Where;
  to: Where | null;
}): JSX.Element {
  const plug = usePlug(),
    sum = (x: Dec | null | undefined): string => (x === null || x === undefined ? '–' : usd ? cash(x) : `${many(x, 8)} ${asset}`),
    m = useMarket(v?.risk?.market);
  useLive(plug.holdings);
  return (
    <div className="facts">
      <Fact name="Fee">{v ? feeAhead(v) : '–'}</Fact>
      <Fact name="Arrives">{v?.arrives ? <b>{usd ? exact(v.arrives) : sum(v.arrives)}</b> : '–'}</Fact>
      {[v?.amount ? lies(plug, asset, from, neg(v.amount)) : null, v?.arrives && to ? lies(plug, asset, to, v.arrives) : null].map((x) =>
        x ? (
          <Fact key={x.name} name={x.name}>
            {sum(x.before)}
            {x.after === null ? null : <> → {sum(x.after)}</>}
          </Fact>
        ) : null,
      )}
      {v?.risk?.after && m ? (
        <Fact name={`${m.base} liquidation moves to`}>{`${priced(m, v.risk.before)} → ${priced(m, v.risk.after)}`}</Fact>
      ) : null}
      {v?.takes ? <Fact name="Takes about">{v.takes < 90 ? `${v.takes} seconds` : `${Math.round(v.takes / 60)} minutes`}</Fact> : null}
    </div>
  );
}
/** Between his own places: a withdrawal is trading to wallet, money from the wallet is wallet to trading. */
export function ShiftForm({ from: a, to: z, amount: said, at }: { from: Where; to: Where; amount?: string; at: number }): JSX.Element {
  const plug = usePlug(),
    step = useStep('wallet'),
    money = plug.money!,
    open = useOpens(),
    frozen = useFrozen(plug),
    ways = useSomeRead(money.ways),
    places = useKnown(money.places),
    [[from, to], put] = useState<readonly [Where, Where]>([a, z]),
    ends = placesOf(plug),
    way = ways.find((w) => w.from === from && w.to === to),
    [text, set] = useState(said ?? ''),
    [share, pick] = useState<string | null>(null);
  useLive(plug.account);
  const n = good(text),
    may = canGo(way),
    // All that the open trades can spare is an amount. The engine's own "all" is what the exchange lets go.
    amount: Dec | 'all' | null = share === '1' && !way?.spares ? 'all' : share && may ? noBetter(mul(may, share, 'floor')) : n;
  const draft: MoneyDraft | null = amount ? { do: 'move', asset: 'USDC', amount, from, to } : null,
    v = draft ? money.preview(draft) : null,
    bad = worst(v?.problems),
    ready = !!draft && bad?.weight !== 'stops',
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    /** Both ways out stand here: the other one is found by whoever presses Withdraw. */
    both = outToAddress(plug, from);
  useKnown(safeOn ? plug.safeMoney?.status : undefined);
  const safeDip = safeOn && draft && ready ? plug.safeMoney!.checkMove(draft) : null;
  const isDip = safeDip?.is === 'dip' && safeDip.line !== null;
  // The sheet lies over the money page, so why less can leave stands here too. What a refusal says already isn't said twice.
  const kept =
    from === 'trading'
      ? places?.find((p) => p.where === 'trading' && !p.aside)?.because?.filter((x) => !bad?.words.includes(x.words))
      : undefined;
  /** The place that is taken already changes sides with the other one, and an amount counts only for the place it was typed for. */
  const lead = (x: Where, y: Where): void => {
    if (x !== from) {
      pick(null);
      set('');
    }
    put([x, y]);
  };
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Sign of="between" />}
          name={both && to === 'wallet' ? 'Withdraw' : to === 'wallet' ? 'Withdraw to your wallet' : `Move to ${PLACE[to]}`}
          sub={`From ${PLACE[from]}`}
        />
        {ends.length > 2 || both
          ? (
              [
                ['From', from, (x: Where) => lead(x, x === to ? from : to)],
                ['To', to, (x: Where) => lead(x === from ? to : from, x)],
              ] as const
            )
              .filter(([name]) => ends.length > 2 || name === 'To')
              .map(([name, on, press]) => (
                <div key={name} className="f-row f-fromto" role="group" aria-label={name}>
                  <span>{name}</span>
                  <div className="f-chips small">
                    {ends
                      .filter((x) => name === 'From' || !both || x !== 'trading')
                      .map((x) => (
                        <button key={x} type="button" aria-pressed={on === x} onClick={() => press(x)}>
                          {both && name === 'To' && x === 'wallet' ? 'Your wallet' : END[x]}
                        </button>
                      ))}
                    {both && name === 'To' ? (
                      <button
                        type="button"
                        aria-pressed={false}
                        onClick={() => open({ k: 'people', from: 'trading', ...(amount && amount !== 'all' ? { amount } : {}) }, at)}
                      >
                        An address
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
          : null}
        <Amount
          label="Amount"
          unit="$"
          text={text}
          set={set}
          share={share}
          pick={pick}
          shares={[
            ['25%', '0.25'],
            ['50%', '0.5'],
            ['75%', '0.75'],
            ['All', '1'],
          ]}
          means={v?.amount ? cash(v.amount) : null}
          wrong={bad?.weight === 'stops' ? plain(bad.words) : null}
        />
        <WalletLeft />
        <BecauseOf of={kept} few={2} />
        <MoneyFacts v={v} usd asset="USDC" from={from} to={to} />
        <Say of={bad ?? (way?.off ? { words: way.off.words, weight: 'stops' } : undefined)} />
        <Say of={v?.keeps ? { words: v.keeps, weight: 'calm' } : undefined} />
        {isDip ? (
          <div className="ph-safe-dip" role="status">
            <p>{safeDip!.line!.words}</p>
            <div className="ph-safe-acts">
              <button
                type="button"
                className="go ph-leave"
                onClick={() => {
                  tick(4);
                  pick(null);
                  set('');
                }}
              >
                {safeDip!.line!.button ?? 'Cancel move'}
              </button>
              <button type="button" className="go quiet ph-still" onClick={() => draft && ready && open({ k: 'suremoney', draft }, at)}>
                Still move
              </button>
            </div>
          </div>
        ) : null}
        <button type="button" className="f-link" onClick={() => lead(to, from)}>
          <Sign of="between" />
          The other way: {PLACE[to]} to {PLACE[from]}
        </button>
        <div className="sh-end" />
      </div>
      {isDip ? null : (
        <GoBar
          off={!ready}
          step={step}
          press={() => draft && ready && open({ k: 'suremoney', draft }, at)}
          note={may ? <>{`${gets(may)} USDC ${frozen ? 'frozen' : 'available'} in ${PLACE[from]}`}</> : undefined}
          answer={
            bad?.weight === 'stops' ? (
              plain(bad.words)
            ) : v?.arrives ? (
              <>
                {exact(v.arrives)} arrives in {PLACE[to]}
              </>
            ) : null
          }
        >
          Review
        </GoBar>
      )}
    </>
  );
}
/** To somebody. It can't be undone, so the review asks for the last four of the address when it is new. */
export function SendForm({
  to,
  name: was,
  asset: first,
  amount,
  said,
  leaves = 'wallet',
  at,
}: {
  to: string;
  name: string | null;
  asset?: string;
  amount?: string;
  /** What it is for, where a form before this one said it. */
  said?: string;
  /** Where it leaves, as chosen before this form. */
  leaves?: Where;
  at: number;
}): JSX.Element {
  const plug = usePlug(),
    step = useStep('wallet'),
    money = plug.money!,
    open = useOpens(),
    frozen = useFrozen(plug),
    name = nameAt(useKnown(money.people), to, was),
    /** What was begun as a withdrawal from trading stays one: it never takes the wallet's money instead. */
    out = leaves === 'trading',
    ways = (useKnown(money.ways) ?? []).filter((w) => w.to === 'somebody' && Number(w.most) > 0 && (!out || w.from === 'trading')),
    [text, set] = useState(amount ?? ''),
    [share, pick] = useState<string | null>(null),
    [note, write] = useState(said ?? '');
  useLive(plug.holdings);
  const coins = [...new Set(ways.map((w) => w.asset))],
    [asset, swap] = useState(first ?? 'USDC'),
    froms = ways
      .filter((w) => w.asset === asset)
      .map((w) => w.from as Where)
      .sort((x) => (x === 'wallet' ? -1 : 1)),
    from = out ? leaves : (froms[0] ?? 'wallet'),
    way = ways.find((w) => w.asset === asset && w.from === from),
    usd = asset === 'USDC';
  const n = good(text),
    may = canGo(way),
    amountIs: Dec | 'all' | null =
      share === '1' && !way?.spares ? 'all' : share && may ? (usd ? noBetter(mul(may, share, 'floor')) : mul(may, share, 'floor')) : n;
  const draft: MoneyDraft | null = amountIs
      ? { do: 'send', asset, amount: amountIs, from, to, ...(note.trim() ? { note: note.trim() } : {}) }
      : null,
    v = draft ? money.preview(draft) : null,
    bad = worst(v?.problems),
    /** What is wrong with whom it goes to, while no amount is typed. Afterwards the preview says it. */
    refuses = useKnown(money.refusesTo),
    notTo = draft ? null : refuses?.(to),
    ready = !!draft && bad?.weight !== 'stops' && (!out || !!way),
    shut = out && !way ? shutOut(plug) : undefined,
    /** Where the wallet has too little and another place of theirs has the rest: without it Review stayed off, and only the review offered it. */
    before = useFirst(out ? null : draft, !ready && !step),
    brings = before?.move ?? null;
  return (
    <>
      <div className="sh-body">
        <Top
          face={<Sign of="person" />}
          name={`Send to ${name ?? 'this address'}`}
          sub={name ? `${to.slice(0, 10)}…${to.slice(-6)}` : 'A wallet address'}
        />
        {/* All of it, to hold against what somebody sent them. */}
        {name ? null : <p className="f-address">{to}</p>}
        {notTo ? <Say of={{ words: notTo, weight: 'stops' }} /> : null}
        <Called address={to} className="f-amount note" wrong={(words) => <p className="f-say warn">{words}</p>} />
        {[asset, ...coins].some((c) => c !== 'USDC') ? (
          <Chips
            row={coins.length > 5}
            of={coins.map((c) => [c === 'USDC' ? 'Dollars' : c, c] as const)}
            on={asset}
            set={(c) => {
              swap(c);
              pick(null);
              set('');
            }}
          />
        ) : null}
        <Amount
          label="Amount"
          unit={usd ? '$' : asset}
          text={text}
          set={set}
          share={share}
          pick={pick}
          shares={[
            ['25%', '0.25'],
            ['50%', '0.5'],
            ['75%', '0.75'],
            ['All', '1'],
          ]}
          means={v?.amount ? (usd ? cash(v.amount) : many(v.amount)) : null}
          wrong={bad?.weight === 'stops' ? plain(bad.words) : null}
          have={usd ? null : (way?.most ?? null)}
        />
        <label className="f-amount note">
          <span>For</span>
          <input
            value={note}
            placeholder="Dinner on Friday"
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        <WalletLeft />
        <MoneyFacts v={v} usd={usd} asset={asset} from={from} to={null} />
        <Say of={bad} />
        {before && !before.move ? <Say of={{ words: before.words, weight: 'warns' }} /> : null}
        <Say of={shut && bad?.weight !== 'stops' ? { words: shut, weight: 'stops' } : undefined} />
        <Say of={v?.keeps ? { words: v.keeps, weight: 'calm' } : undefined} />
        {/* each danger comes as a warning too, and the first of them stands above */}
        {way?.dangers
          .filter((d) => d !== bad?.words)
          .map((d) => (
            <p key={d} className="f-say">
              {d}
            </p>
          ))}
        <div className="sh-end" />
      </div>
      <GoBar
        off={!ready && !brings}
        step={step ?? (before?.move === null ? before.step : undefined)}
        press={() => (brings ? open(brings, at) : draft && ready && open({ k: 'suremoney', draft }, at))}
        note={
          may ? (
            <>
              {usd ? `${gets(may)} USDC` : `${many(may)} ${asset}`} {frozen ? 'frozen' : 'available'} in {PLACE[from]}
            </>
          ) : out && sendUnread(plug, from) ? (
            `${END[from]}: not read`
          ) : undefined
        }
        answer={
          bad?.weight === 'stops' ? (
            plain(bad.words)
          ) : v?.arrives ? (
            <>{usd ? exact(v.arrives) : `${many(v.arrives, 8)} ${asset}`} arrives</>
          ) : null
        }
      >
        {before?.move ? `Move ${exact(before.amount)} from trading first` : 'Review'}
      </GoBar>
    </>
  );
}
