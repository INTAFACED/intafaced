import { Win } from '../rooms/payday/win.tsx';
import { whichDollars } from '../../base/command/numbers.ts';
import { Payday, PaydayReady, useBillsInPayday } from '../rooms/payday/index.tsx';
/** Phone Money room: where balances lie, what moves, and who you send to. */
import { Suspense, useContext, useEffect, useState, type JSX } from 'react';
import { add, cmp, isDec, sub } from '../../base/dec.ts';
import { cents as safeCents } from '../../base/safe-short.ts';
import { Pots, underPots } from '../rooms/pots.tsx';
import { isMoneyMove, oneLineOn } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { useCovered } from '../../base/veil.ts';
import { countedIn, gapLine } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { AskReferral } from '../rooms/referral.tsx';
import { KeepUsual } from '../../base/use-smaller-next.ts';
import type { Bill, Dec, Live } from '../../plug.ts';
import type { Move, Where } from '../../plug/money.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { Beside, linesElsewhere, useElsewhere } from '../columns/beside.tsx';
import { shareText, useShares } from '../columns/home.tsx';
import { HouseIs, Sign, useKnown, usePlug, when } from '../columns/kit.tsx';
import { cash, tone } from '../columns/figure.ts';
import { MonthLines } from '../columns/months.tsx';
import { plainly } from '../columns/number.ts';
import { useAmount } from '../columns/which-number.tsx';
import { KEPT_ROW, useKeptCount, useKeptSilent } from '../columns/doors.tsx';
import { useBillNoted } from '../columns/bill-noted.ts';
import { BecauseOf } from '../columns/because.tsx';
import {
  EARNS_HERE,
  NOT_SAID,
  freePart,
  heldName,
  heldShort,
  isWayIn,
  usePlaces,
  leavesOf,
  useAllLeaves,
  useByName,
} from '../columns/leaves.ts';
import { Unread, Why, useGap, useUnread } from '../columns/state.tsx';
import { saysBehind, useNoMoves } from '../columns/state-move.tsx';
import { dueWords, outcomeOf, whenEnded } from '../columns/outcome.ts';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { SIMULATED, useSimulated } from '../columns/simulated.tsx';
import { PAYS_OUT, usePaysOut } from '../columns/pays-out.ts';
import { SELLS, SELLS_WHAT, ShopRow, useSells, useShops } from '../columns/sells.ts';
import { known, placePage } from '../columns/trail.ts';
import { shadeOf, useLook } from '../glass/tone.ts';
import { useCountedOn } from '../from-wallet/form.ts';
import { PhoneFromWallet } from '../from-wallet/phone.tsx';
import { usePay } from '../pay/here.ts';
import { PhonePeople } from '../pay/phone.tsx';
import { WalletLeft } from '../pay/wallet-asks.tsx';
import { PhoneSpend } from '../spend/phone.tsx';
import { useSpend } from '../spend/said.ts';
import { came, saidOf } from './add.tsx';
import { Line, Presses, Title, Tube, useLines } from './home.tsx';
import { useOpens } from './opens.ts';
import { Pane } from './pool.tsx';
import { Lead } from './room-lead.tsx';

const WHERE: Record<Where, readonly [string, string]> = {
  trading: ['Trading', 'chart'],
  wallet: ['Your wallet', 'wallet'],
  spending: ['Spending', 'card'],
  savings: ['Savings', 'grows'],
  protected: ['Protected money', 'shield'],
  ideas: ['Ideas and copies', 'find'],
  orders: ['Wallet for orders', 'clock'],
};
const USABLE: Record<Where, string> = {
  wallet: 'in wallet',
  trading: 'in trading',
  spending: 'to spend',
  savings: 'in savings',
  protected: 'in protected money',
  ideas: 'with your ideas and copies',
  orders: 'for orders',
};
/** It stands under "Can leave now", so each of them says itself that it can't. */
const HELD_IN: Record<Where, string> = {
  wallet: 'held in wallet',
  trading: 'held in trading',
  spending: 'held in Spending',
  savings: 'held in savings',
  protected: 'held in protected money',
  ideas: 'held with your ideas and copies',
  orders: 'held for orders from your wallet',
};
const lower = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);
const FaceOf = ({ m }: { m: Move }): JSX.Element => (
  <Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' || m.kind === 'receive' ? 'in' : 'between'} />
);

const DAY_MS = 86_400_000;
const NO_BILLS: Live<readonly Bill[]> = still<readonly Bill[]>({ is: 'known', value: [], at: 0 });
const NO_SAFE_STATUS: Live<SafeMoneyStatus | null> = still<SafeMoneyStatus | null>({ is: 'known', value: null, at: 0 });
const billDaysLeft = (b: Bill): number =>
  b.dueAt !== undefined && Number.isFinite(b.dueAt) ? Math.ceil((b.dueAt - Date.now()) / DAY_MS) : Math.trunc(b.dueDays);
const billDueLabel = (left: number): string =>
  left < 0 ? 'overdue' : left === 0 ? 'due today' : left === 1 ? 'due tomorrow' : `in ${left}d`;

function PhoneBillAmount({ amount }: { amount: string }): JSX.Element {
  return <span className="ph-b-amt">{useCovered(cash(amount))}</span>;
}

/** What moves: no cent more than goes. */
const shortUsd = (amount: Dec): string => safeCents(amount, false, 'floor');
/** `way`: what is missing or has to stay is rounded up, what is there or moves is rounded down, as Home and the answers say it. */
function PhoneSafeFigure({ amount, way }: { amount: Dec; way: 'ceil' | 'floor' }): JSX.Element {
  return <strong>{useCovered(safeCents(amount, false, way))}</strong>;
}

export function PhoneBills(): JSX.Element | null {
  const plug = usePlug();
  const open = useOpens();
  const who = useKnown(plug.who);
  const managed = useBillsInPayday();
  const billsState = useLive(plug.bills ?? NO_BILLS);
  const bills = billsState.is === 'known' || billsState.is === 'old' ? billsState.value : undefined;
  const safeEnabled = oneLineOn() && Boolean(plug.safeMoney);
  const safeStatusState = useLive(safeEnabled && plug.safeMoney ? plug.safeMoney.status : NO_SAFE_STATUS);
  const safeStatus = safeStatusState.is === 'known' || safeStatusState.is === 'old' ? safeStatusState.value : undefined;
  const safeLine = useKnown(safeEnabled ? plug.safeMoney?.line : undefined);
  const pots = useKnown(safeEnabled ? plug.safeMoney?.setting : undefined)?.pots;
  const saveError = useKnown(plug.safeMoney?.saveError);
  const account = useKnown(safeEnabled ? plug.account : undefined);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('7');
  const [error, setError] = useState<string | null>(null);
  const [editingSafe, setEditingSafe] = useState(false);
  const [safeInput, setSafeInput] = useState('');
  const [safeErr, setSafeErr] = useState<string | null>(null);
  const due = useAmount(amount, setAmount);
  const apart = useAmount(safeInput, setSafeInput);
  const shown = Boolean(plug.bills) && plug.mode !== 'watching' && !(managed && !safeEnabled);
  const isUnread = Boolean(billsState.is === 'unknown' || (safeEnabled && safeStatusState.is === 'unknown'));
  const isLoading = Boolean(!isUnread && (billsState.is === 'loading' || (safeEnabled && safeStatusState.is === 'loading')));
  const stands = shown && !isUnread && !isLoading;
  const form = useBillNoted(stands, (bill) => {
    setAdding(true);
    setError(null);
    // What they wrote there already stays, unless Search was told something else.
    if (bill.name !== undefined) setName(bill.name);
    if (bill.amount !== undefined) setAmount(bill.amount);
    if (bill.days !== undefined) setDays(bill.days);
  });
  if (!shown) return null;
  const list = bills ?? [];
  const unreadWords =
    (safeEnabled && safeStatusState.is === 'unknown' ? safeStatusState.why : undefined) ??
    (billsState.is === 'unknown' ? billsState.why : undefined) ??
    'Your safe money and bills can’t be read right now.';

  if (isUnread || isLoading) {
    return (
      <Pane className={safeEnabled ? 'ph-bills ph-safe' : 'ph-bills'} label={safeEnabled ? 'Safe money' : 'Upcoming bills'}>
        <Title>{safeEnabled ? 'Safe money' : 'Upcoming bills'}</Title>
        <p className="ph-s-status" role="status">
          {isUnread ? unreadWords : safeEnabled ? 'Checking your safe money…' : 'Checking your bills…'}
        </p>
        {isUnread && plug.safeMoney?.retry ? (
          <button type="button" className="ph-b-add" onClick={() => plug.safeMoney?.retry?.()}>
            Try again
          </button>
        ) : null}
      </Pane>
    );
  }

  const save = (): void => {
    if (!who || who.as !== 'person') {
      setError('Sign in before saving a bill.');
      return;
    }
    const cleanName = name.trim();
    const cleanAmount = plainly(amount.trim().replace(/^\$\s*/, ''));
    const trimmedDays = days.trim();
    const cleanDays = /^\d+$/.test(trimmedDays) ? Number(trimmedDays) : Number.NaN;
    if (!cleanName) {
      setError('Enter a name for this bill.');
      return;
    }
    const which = whichDollars(cleanAmount);
    if (which) {
      setError(which);
      return;
    }
    if (!isDec(cleanAmount) || cmp(cleanAmount, '0') <= 0) {
      setError('Enter an amount above zero.');
      return;
    }
    if (!Number.isFinite(cleanDays) || cleanDays < 0 || cleanDays > 45) {
      setError('Due days must be between 0 and 45.');
      return;
    }
    const beforeCount = list.length;
    plug.bills!.set([
      ...list,
      { id: '', name: cleanName, amount: cleanAmount, dueAt: Date.now() + cleanDays * DAY_MS, dueDays: cleanDays },
    ]);
    const afterRead = plug.bills!.read();
    if (!((afterRead.is === 'known' || afterRead.is === 'old') && afterRead.value.length > beforeCount)) {
      setError('Your account is still loading. Try saving again in a moment.');
      return;
    }
    setName('');
    setAmount('');
    setDays('7');
    setError(null);
    setAdding(false);
  };

  const openSafeEdit = (): void => {
    setSafeInput(safeStatus?.target ?? safeStatus?.suggestedFromBills ?? '');
    setSafeErr(null);
    setEditingSafe(true);
  };

  const saveSafe = (): void => {
    if (!who || who.as !== 'person') {
      setSafeErr('Sign in before setting safe money.');
      return;
    }
    const trimmed = safeInput.trim();
    if (!trimmed) {
      const less = underPots(null, pots, safeStatus?.billsTotal);
      if (less) {
        setSafeErr(less);
        return;
      }
      plug.safeMoney!.setTarget(null);
      setSafeErr(null);
      setEditingSafe(false);
      return;
    }
    const clean = plainly(trimmed.replace(/^\$\s*/, ''));
    const which = whichDollars(clean);
    if (which) {
      setSafeErr(which);
      return;
    }
    if (!isDec(clean) || cmp(clean, '0') < 0) {
      setSafeErr('Enter a dollar amount of zero or more.');
      return;
    }
    const less = underPots(clean, pots, safeStatus?.billsTotal);
    if (less) {
      setSafeErr(less);
      return;
    }
    if (!plug.safeMoney!.setTarget(clean)) {
      setSafeErr('Your safe money can’t be read right now. Try again in a moment.');
      return;
    }
    setSafeErr(null);
    setEditingSafe(false);
  };

  const billsBlock = adding ? (
    <form
      ref={form}
      className="ph-b-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="ph-b-field">
        <span>Bill</span>
        <input type="text" value={name} placeholder="Rent on the 1st" maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="ph-b-pair">
        <label className="ph-b-field">
          <span>Amount ($)</span>
          <input type="text" {...due.field} placeholder="2500" />
        </label>
        <label className="ph-b-field">
          <span>Due in (days)</span>
          <input type="number" min={0} max={45} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      </div>
      {due.which}
      {error && !due.asks ? (
        <p className="words ph-b-err" role="status">
          {error}
        </p>
      ) : null}
      <button type="submit" className="ph-b-save">
        {managed ? 'Save reminder' : 'Save bill'}
      </button>
    </form>
  ) : list.length === 0 ? (
    <p className="words">
      {safeEnabled
        ? 'Add a bill and its amount counts as safe money until it’s paid.'
        : 'Add bills due in the next 45 days so orders warn before putting them short.'}
    </p>
  ) : (
    <ul className="ph-b-list">
      {list.map((b) => (
        <li key={b.id} className="ph-b-row">
          <span className="ph-b-name">
            <b>{b.name}</b>
            <small>{billDueLabel(billDaysLeft(b))}</small>
          </span>
          <PhoneBillAmount amount={b.amount} />
          <button
            type="button"
            className="ph-b-del"
            aria-label={`Remove ${b.name}`}
            onClick={() => plug.bills!.set(list.filter((x) => x.id !== b.id))}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );

  if (!safeEnabled) {
    return (
      <Pane className="ph-bills" label="Upcoming bills">
        <Title
          more={
            <button
              type="button"
              className="ph-b-add"
              onClick={() => {
                setAdding((v) => !v);
                setError(null);
              }}
            >
              {adding ? 'Cancel' : '+ Add bill'}
            </button>
          }
        >
          Upcoming bills
        </Title>
        {saveError && !adding ? (
          <p className="words ph-b-err" role="status">
            {saveError}
          </p>
        ) : null}
        {billsBlock}
      </Pane>
    );
  }

  const configured = Boolean(safeStatus?.configured && safeStatus.target && cmp(safeStatus.target, '0') > 0);
  const showSafeForm = editingSafe || !configured;
  const trimmedSafe = safeInput.trim();
  const cleanedSafe = trimmedSafe ? plainly(trimmedSafe.replace(/^\$\s*/, '')) : '';
  const canSaveSafe = Boolean(trimmedSafe && isDec(cleanedSafe) && (editingSafe ? cmp(cleanedSafe, '0') >= 0 : cmp(cleanedSafe, '0') > 0));
  const placeWord = safeStatus?.singleBalanceExchange ? 'has left the exchange' : 'is outside trading';
  const tradingDollars = account?.inTrading ?? account?.equity ?? null;
  const inTransitPos = Boolean(safeStatus?.inTransitToSafe && cmp(safeStatus.inTransitToSafe, '0') > 0);
  const allShortfallInTrading = Boolean(
    configured &&
    safeStatus &&
    !safeStatus.covered &&
    safeStatus.outsideSafe !== null &&
    cmp(safeStatus.outsideSafe, '0') === 0 &&
    safeStatus.shortfall &&
    !inTransitPos &&
    tradingDollars !== null &&
    cmp(tradingDollars, safeStatus.shortfall) >= 0,
  );
  const showTradingNote = Boolean(
    configured &&
    safeStatus &&
    !safeStatus.covered &&
    safeStatus.outsideSafe !== null &&
    tradingDollars !== null &&
    cmp(tradingDollars, '0') > 0,
  );
  const winLine = safeLine?.moment === 'win' && isMoneyMove(safeLine.press) ? safeLine : null;

  return (
    <Pane className="ph-bills ph-safe" label="Safe money">
      <Title
        more={
          configured ? (
            <button type="button" className="ph-b-add" onClick={() => (editingSafe ? setEditingSafe(false) : openSafeEdit())}>
              {editingSafe ? 'Cancel' : 'Change'}
            </button>
          ) : null
        }
      >
        Safe money
      </Title>
      {showSafeForm ? (
        <form
          className="ph-b-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveSafe();
          }}
        >
          <label className="ph-b-field">
            <span>Keep out of trading</span>
            <span className="ph-s-input">
              <em aria-hidden="true">$</em>
              <input type="text" {...apart.field} placeholder="" />
            </span>
          </label>
          {apart.which}
          {(safeErr && !apart.asks) || saveError ? (
            <p className="words ph-b-err" role="status">
              {safeErr ?? saveError}
            </p>
          ) : null}
          <div className="ph-s-btns">
            <button type="submit" className="ph-b-save" disabled={!canSaveSafe}>
              Keep separate
            </button>
            {editingSafe && safeStatus?.explicitTarget && !pots?.length ? (
              <button
                type="button"
                className="ph-b-add"
                onClick={() => {
                  plug.safeMoney!.setTarget(null);
                  setEditingSafe(false);
                  setSafeErr(null);
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="ph-s-summary">
          <div className="ph-s-head">
            <span>Must stay safe</span>
            <PhoneSafeFigure amount={safeStatus!.target!} way="ceil" />
          </div>
          {saveError ? (
            <p className="words ph-b-err" role="status">
              {saveError}
            </p>
          ) : null}
          {safeStatus?.outsideSafe === null ? (
            <p className="ph-s-status" role="status">
              {safeStatus.unknownReason ?? 'The safe money outside trading is unknown right now.'}
            </p>
          ) : safeStatus?.covered ? (
            <p className="ph-s-status" role="status">
              All of it {placeWord}.
            </p>
          ) : safeStatus ? (
            <>
              <p className="ph-s-status warn" role="status">
                {allShortfallInTrading && safeStatus.shortfall ? (
                  <>
                    <PhoneSafeFigure amount={safeStatus.shortfall} way="ceil" /> of it is still in trading.
                  </>
                ) : (
                  <>
                    <PhoneSafeFigure amount={safeStatus.outsideCents ?? safeStatus.outsideSafe!} way="floor" /> {placeWord}
                    {safeStatus.shortfall ? (
                      <>
                        {' '}
                        — <PhoneSafeFigure amount={safeStatus.shortfall} way="ceil" /> short.
                      </>
                    ) : (
                      '.'
                    )}
                  </>
                )}
              </p>
              {showTradingNote ? <p className="ph-s-note">Money in trading can be lost, so it never counts as safe.</p> : null}
              {safeStatus.inTransitToSafe && cmp(safeStatus.inTransitToSafe, '0') > 0 ? (
                <p className="ph-s-note">
                  <PhoneSafeFigure amount={safeStatus.inTransitToSafe} way="floor" /> is already on its way out.
                </p>
              ) : null}
              {safeStatus.moveOffer ? (
                <div className="ph-s-offer">
                  <button
                    type="button"
                    className="ph-b-save"
                    onClick={() => open({ k: 'suremoney', draft: safeStatus.moveOffer!.draft }, -1)}
                  >
                    Move {shortUsd(safeStatus.moveOffer.amount)} out
                  </button>
                  <small className="ph-s-note">
                    {cmp(safeStatus.moveOffer.fee, '0') > 0
                      ? `${shortUsd(safeStatus.moveOffer.arrives)} arrives (${safeStatus.moveOffer.fee} USDC fee). `
                      : ''}
                    Needs your wallet signature.
                  </small>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}
      {winLine && (!configured || safeStatus?.covered) ? (
        <div className="ph-s-offer ph-s-win" role="status">
          <p className="ph-s-status">{winLine.words}</p>
          {winLine.button ? (
            <button
              type="button"
              className="ph-b-save"
              onClick={() => open({ k: 'suremoney', draft: winLine.press as Extract<typeof winLine.press, { do: 'move' }> }, -1)}
            >
              {winLine.button}
            </button>
          ) : null}
        </div>
      ) : null}
      {safeStatus && !editingSafe ? (
        <Pots target={safeStatus.target} billsNeed={safeStatus.billsTotal} c="ph-b" sub="ph-s-sub" field="ph-b-field" />
      ) : null}
      <div className="ph-s-sub">
        <div className="ph-s-sub-head">
          <span>{managed ? 'Bill reminders' : 'Upcoming bills'}</span>
          <button
            type="button"
            className="ph-b-add"
            onClick={() => {
              setAdding((v) => !v);
              setError(null);
            }}
          >
            {adding ? 'Cancel' : managed ? '+ Add reminder' : '+ Add bill'}
          </button>
        </div>
        {saveError && !adding ? (
          <p className="words ph-b-err" role="status">
            {saveError}
          </p>
        ) : null}
        {managed && !adding ? <p className="words">Review bills and reminders in Pay yourself.</p> : billsBlock}
      </div>
    </Pane>
  );
}
/** The newest year for a tax form. Its page has every year, each with its file. */
function PhoneTaxes(): JSX.Element | null {
  const plug = usePlug(),
    years = useKnown(plug.money?.years),
    y = years?.[0];
  if (!plug.money?.years || years?.length === 0) return null;
  return (
    <Pane label="Tax reports">
      <Title to={{ k: 'taxes' }}>Tax reports</Title>
      {y ? (
        <Line
          className="thin"
          to={{ k: 'taxes' }}
          face={<Sign of="dollar" />}
          name={y.running ? `${y.id} so far` : y.id}
          b={<span className={tone(y.booked)}>{cash(y.booked, true)}</span>}
        />
      ) : (
        <Why what="Your tax reports" of={[plug.money.years]} />
      )}
    </Pane>
  );
}
/** The month that runs, line by line. Its page has every month, each with its file. */
function PhoneMonth(): JSX.Element | null {
  const plug = usePlug(),
    [stands, see] = useState(false);
  // The room is built ahead and hidden: the months are asked for once somebody sees it, as on the laptop.
  useEffect(() => {
    see(true);
    return () => see(false);
  }, []);
  const of = stands ? plug.money?.statements : plug.money?.preparedStatements,
    months = useKnown(of),
    s = months?.[0];
  if (!plug.money?.statements || months?.length === 0) return null;
  return (
    <Pane label="Month by month">
      <Title to={{ k: 'months' }} more={s ? <span className="dim">{s.name}</span> : null}>
        Month by month
      </Title>
      {s ? <MonthLines s={s} low /> : <Why what="Your months" of={[of]} />}
    </Pane>
  );
}
export function MoneyRoom(): JSX.Element {
  const gap = useGap(usePlug().money?.places);
  const plug = usePlug(),
    simulated = useSimulated(plug),
    none = useNoMoves(),
    open = useOpens(),
    sell = useSells(),
    desk = usePaysOut(),
    shops = useShops(),
    pay = usePay(),
    unkept = useKeptCount(plug) === 0,
    silentKept = useKeptSilent(plug);
  useLines(plug);
  useLook();
  const { leave } = useContext(HouseIs),
    passes = useKnown(plug.more?.goes)?.find((one) => one.room.name === 'passes'),
    { places, gaps, byPlace } = usePlaces(),
    elsewhere = useElsewhere(plug),
    missing = useKnown(missingOf(plug)),
    on = useCountedOn(),
    people = useKnown(plug.money?.people) ?? [],
    moves = useKnown(plug.money?.moves) ?? [],
    parts = useShares(),
    first = parts.slice(0, parts.length > 8 ? 7 : 8),
    others = parts.slice(first.length);
  // What stands still until they do something is never told as if it were already travelling.
  const waits = moves.filter((m) => m.needs && !m.endedAt),
    going = moves.filter((m) => !m.needs && !m.endedAt && !m.unread),
    done = moves.filter((m) => m.endedAt).slice(0, 6);
  // The same sum as on the Mac and in the search line, and under it the places it lies in.
  const left = useAllLeaves(),
    byName = useByName(places.find((p) => p.where === 'wallet' && !p.aside)),
    /** Nothing can go anywhere, and there is money to pay somebody with: then that is what the figure says. */ onlyByName =
      byName && left?.now && cmp(left.amount, '0') <= 0 ? (left.kept?.left ?? byName.amount) : null,
    /** Beside a borrowed account their own wallet is in no sum. */ says = places
      .filter((p) => !p.aside)
      .map((p) => ({ where: p.where, amount: leavesOf(p, gaps).amount, worth: freePart(p) })),
    ready = says.flatMap((x) => (x.amount !== null && cmp(x.amount, '0') > 0 ? [{ ...x, amount: x.amount }] : [])),
    /** A place has the sum here that it has under "Balances". The figure above promises no cent that isn't there: what it is less by is named. */ less =
      left ? sub(add(byName?.part ?? '0', ...ready.map((x) => x.worth)), add(byName?.amount ?? '0', ...ready.map((x) => x.amount))) : '0',
    /** What is there and can't leave, under the laptop's own names. Of a place that nobody could read, or whose limit nobody said, that is told below. */ held =
      places
        .filter((p) => !p.aside && p.read !== 'unknown')
        .flatMap((p) =>
          (byName && p.where === 'wallet' ? byName.stuck : p.stuck)
            .filter((x) => x.why === 'loan' || (x.why !== 'check' && cmp(x.amount, '0.01') >= 0))
            .map((x) => {
              const name = heldName(p, x);
              return { id: `${p.where}-${x.why}-${x.words}`, amount: x.amount, words: name ? lower(name) : HELD_IN[p.where] };
            }),
        ),
    /** Its money is there, and only what may leave of it was not said. */ unsaid = says.filter(
      (x) => x.amount === null && places.some((p) => p.where === x.where && p.read !== 'unknown'),
    ),
    silent = useUnread(),
    shut = useShut(plug),
    /** One calm line for all places that don't answer. */ beyond = (missing ?? gaps).filter(
      (g) => !(shut && g.unconnected) && (silent.length < 2 || (!silent.some((x) => x.id === g.id) && !g.id.startsWith('leaves-'))),
    ),
    hold = plug.holdings.read(),
    unread = places.filter((p) => p.read === 'unknown'),
    lost = hold.is === 'unknown' || (places.length > 0 && unread.length === places.length),
    [main, cents] = (lost || plug.money?.mayLeave.read().is === 'unknown' ? NOT_SAID : left ? cash(onlyByName ?? left.amount) : gap).split(
      '.',
    );
  // A coin without a price has no share in a picture of shares: it is counted beside it, never left out in silence.
  const blank = known(
    usePart(
      plug.holdings,
      (list) =>
        new Set(
          countedIn(list)
            .filter((h) => !h.value && cmp(h.amount, '0') > 0)
            .map((h) => h.asset),
        ).size,
    ),
  );
  const spend = useSpend();
  return (
    <div className="money">
      {spend ? (
        <PhoneSpend said={spend} />
      ) : (
        <Lead
          label={onlyByName ? 'Can be paid by name now' : (left?.label ?? 'Can leave now')}
          figure={
            <>
              {main}
              {cents ? <i>{`.${cents}`}</i> : null}
            </>
          }
        >
          {lost ? (
            <span>It can’t be read right now</span>
          ) : left?.kept ? (
            <span className="kept">{left.kept.words}</span>
          ) : ready.length || byName || held.length || unread.length || unsaid.length ? (
            <>
              {ready.map((x) => (
                <span key={x.where}>
                  {cash(x.worth)} {USABLE[x.where]}
                </span>
              ))}
              {byName ? <span>{cash(byName.part)} to pay by name</span> : null}
              {cmp(less, '0') > 0 ? <span>less {cash(less)} rounding</span> : null}
              {held.map((x) => (
                <span key={x.id}>
                  {cash(x.amount)} {x.words}
                </span>
              ))}
              {unread.map((p) => (
                <span key={p.where}>{WHERE[p.where][0]} not read</span>
              ))}
              {unsaid.map((x) => (
                <span key={x.where}>{WHERE[x.where][0]} not known</span>
              ))}
            </>
          ) : (
            ' '
          )}
        </Lead>
      )}
      {shut ? (
        <p className="m-shut">
          <ShutWallet next={shut} />
        </p>
      ) : null}
      <WalletLeft />
      <BecauseOf of={places.find((p) => p.where === 'trading' && !p.aside)?.because} few={2} />
      <KeepUsual plug={plug} />
      <Presses people={!!pay} />
      <PaydayReady on={Pane} />
      <AskReferral plug={plug} on={Pane} />
      {waits.length ? (
        <Pane className="warm" needs label="Needs you">
          <Title>Needs you</Title>
          {waits.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={outcomeOf(m).under}
              mid={
                <em className="press">{m.needs!.what === 'code' ? 'Enter code' : m.needs!.what === 'signature' ? 'Sign it' : 'Go on'}</em>
              }
            />
          ))}
        </Pane>
      ) : null}
      {pay ? (
        <PhonePeople
          address={
            <button type="button" className="to-address" onClick={() => open({ k: 'people' }, -1)}>
              To an address
            </button>
          }
        />
      ) : null}
      {going.length ? (
        <Pane label="On its way">
          <Title>On its way</Title>
          {going.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={dueWords(m)}
            />
          ))}
        </Pane>
      ) : null}
      <Pane className="places" label="Balances">
        <Title to={{ k: 'worth' }}>Balances</Title>
        {simulated ? <p className="words">{SIMULATED}</p> : null}
        {places.map((p) => (
          <Line
            key={p.where}
            className="place"
            {...(p.where === 'savings' && leave ? { press: () => leave({ room: 'more', part: 'savings' }) } : { to: placePage(p.where) })}
            face={<Sign of={WHERE[p.where][1]} />}
            name={WHERE[p.where][0]}
            sub={
              p.where === 'wallet'
                ? on
                  ? `On ${on}`
                  : 'Only you'
                : isWayIn(p)
                  ? EARNS_HERE
                  : p.where === 'protected' && silentKept
                    ? KEPT_ROW.silent
                    : heldShort(p)
            }
            mid={
              <span className="fill">
                <i
                  style={{
                    width:
                      !p.aside && byPlace.has(p.where) && cmp(p.value, '0') > 0
                        ? `max(1.5%, ${byPlace.get(p.where)!.replace('<', '')})`
                        : 0,
                  }}
                />
              </span>
            }
            b={p.read === 'unknown' ? 'Not read' : cash(p.value)}
            d={p.read === 'unknown' ? '' : <span className="dim">{p.aside ? 'not counted' : (byPlace.get(p.where) ?? '–')}</span>}
          />
        ))}
        {elsewhere.flatMap(linesElsewhere).map((x) => (
          <Line
            key={x.id}
            to={{ k: 'worth' }}
            face={<Sign of="wallet" />}
            name={x.name}
            sub={x.id.endsWith('-way') ? 'In the total' : 'Not open now'}
            b={x.amount === null ? 'Not read' : cash(x.amount)}
          />
        ))}
        {passes && leave ? (
          <Line
            press={() => leave({ room: 'more', part: 'passes' })}
            face={<Sign of="card" />}
            name="Shop passes"
            sub={passes.now}
            b={
              <span className="dim" data-verb>
                Open
              </span>
            }
          />
        ) : null}
        {unkept ? (
          <Line
            to={KEPT_ROW.to}
            face={<Sign of="shield" />}
            name={KEPT_ROW.name}
            sub={KEPT_ROW.does}
            b={<span className="dim">{KEPT_ROW.press}</span>}
          />
        ) : null}
        {silent.length > 1 ? (
          <p className="words">
            <Unread all={silent} />
          </p>
        ) : null}
        {beyond.map((g) => (
          <p key={g.id} className="words warn">
            {gapLine(g)}
          </p>
        ))}
        <Beside listed />
      </Pane>
      {sell ? (
        <Pane label={SELLS}>
          <Line press={sell} face={<Sign of="in" />} name={SELLS} sub={SELLS_WHAT} />
          {shops ? (
            <Suspense fallback={null}>
              <ShopRow more={shops} draw={({ name, sub, go }) => <Line press={go} face={<Sign of="wallet" />} name={name} sub={sub} />} />
            </Suspense>
          ) : null}
        </Pane>
      ) : null}
      {desk ? (
        <Pane label={PAYS_OUT}>
          <Line press={desk.go} face={<Sign of="people" />} name={PAYS_OUT} sub={desk.says} />
        </Pane>
      ) : null}
      <PhoneFromWallet />
      <Payday inline on={Pane} />
      <Win open={(id) => open({ k: 'move', id }, -1)} />
      <PhoneBills />
      {parts.length > 1 ? (
        <Pane className="made" label="Allocation">
          <Title
            to={{ k: 'worth' }}
            more={
              <span className="dim">
                {others.length
                  ? `${parts.length - (parts.some((x) => x.id === 'USDC') ? 1 : 0)} coins${parts.some((x) => x.id === 'USDC') ? ' and dollars' : ''}`
                  : ''}
              </span>
            }
          >
            Allocation
          </Title>
          <Tube />
          <div className="m-of">
            {first.map((x) => (
              <button key={x.id} type="button" onClick={() => open(x.id === 'USDC' ? { k: 'worth' } : { k: 'coin', id: x.id }, -1)}>
                <i style={{ background: shadeOf(x.id, parts) }} />
                <b>{x.name}</b>
                <span>{shareText(x)}</span>
              </button>
            ))}
            {others.length ? (
              <button type="button" onClick={() => open({ k: 'worth' }, -1)}>
                <i className="more" />
                <b>{others.length} more</b>
                <span>{shareText(...others)}</span>
              </button>
            ) : null}
          </div>
          {blank ? (
            <p className="words">{blank === 1 ? 'One more coin has no price right now' : `${blank} more coins have no price right now`}</p>
          ) : null}
        </Pane>
      ) : null}
      {pay ? null : (
        <Pane className="people" label="People">
          <Title to={{ k: 'people' }}>Send money</Title>
          <div className="faces" style={{ gridTemplateColumns: `repeat(${Math.max(4, Math.min(4, people.length) + 1)},minmax(0,1fr))` }}>
            {people.slice(0, 4).map((p) => (
              <button key={p.id} type="button" onClick={() => open({ k: 'send', to: p.address, name: p.name }, -1)}>
                {p.name ? <i>{[...p.name][0]!.toUpperCase()}</i> : <Sign of="person" />}
                <b>{p.name ?? `${p.address.slice(0, 6)}…`}</b>
                <small>{p.lastSent ? when(p.lastSent) : ''}</small>
              </button>
            ))}
            <button type="button" onClick={() => open({ k: 'people' }, -1)}>
              <i className="new">
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M8 3.500v9M3.500 8h9" />
                </svg>
              </i>
              <b>New</b>
              <small />
            </button>
          </div>
        </Pane>
      )}
      <Pane className="moved" label="Transfers">
        <Title>Transfers</Title>
        {done.map((m) => (
          <Line
            key={m.id}
            className="thin"
            to={{ k: 'move', id: m.id }}
            face={<FaceOf m={m} />}
            name={outcomeOf(m).line}
            sub={outcomeOf(m).from}
            b={<span className="dim">{whenEnded(m)}</span>}
          />
        ))}
        {done.length
          ? null
          : came(plug).map((e) => (
              <Line
                key={e.id}
                className="thin"
                to={{ k: 'line', id: e.id }}
                face={<Sign of={e.what === 'deposit' ? 'in' : 'out'} />}
                name={saidOf(e.words)}
                b={<span className="dim">{when(e.at)}</span>}
              />
            ))}
        {(done.length || came(plug).length) && !saysBehind(none) ? null : <p className="words">{none}</p>}
      </Pane>
      <PhoneMonth />
      <PhoneTaxes />
      <div className="home-end" />
    </div>
  );
}
