import { useBillsInPayday } from '../rooms/payday/index.tsx';
import { whichDollars } from '../../base/command/numbers.ts';
/**
 * Quiet Night-look Safe money & upcoming bills pane on Money (next 45 days).
 * Behind the off-by-default `one-line` switch, "Money that must stay safe" and "Upcoming bills" live in one place
 * with one calculation. When `one-line` is off, renders the unchanged Upcoming bills pane.
 */
import { useState, type JSX } from 'react';
import { cmp, isDec } from '../../base/dec.ts';
import { cents as safeCents } from '../../base/safe-short.ts';
import { isMoneyMove, oneLineOn } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { useLive } from '../../base/use-live.ts';
import { useCovered } from '../../base/veil.ts';
import { ManualMark } from '../../base/manual-mark.tsx';
import type { Bill, Dec, Live } from '../../plug.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import { useBillNoted } from '../columns/bill-noted.ts';
import { useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { plainly } from '../columns/number.ts';
import { useAmount } from '../columns/which-number.tsx';
import { Pots, underPots } from '../rooms/pots.tsx';
import { Title } from './parts.tsx';
import { Pane } from './pool.tsx';

const DAY_MS = 86_400_000;
const NO_BILLS: Live<readonly Bill[]> = still<readonly Bill[]>({ is: 'known', value: [], at: 0 });
const NO_SAFE_STATUS: Live<SafeMoneyStatus | null> = still<SafeMoneyStatus | null>({ is: 'known', value: null, at: 0 });

function daysLeft(b: Bill): number {
  if (b.dueAt !== undefined && Number.isFinite(b.dueAt)) {
    return Math.ceil((b.dueAt - Date.now()) / DAY_MS);
  }
  return Math.trunc(b.dueDays);
}

function dueLabel(left: number): string {
  if (left < 0) return 'overdue';
  if (left === 0) return 'due today';
  if (left === 1) return 'due tomorrow';
  return `in ${left}d`;
}

function BillAmount({ amount }: { amount: string }): JSX.Element {
  return <span className="mb-amt">{useCovered(cash(amount))}</span>;
}

/** What moves: no cent more than goes. */
const shortUsd = (amount: Dec): string => safeCents(amount, false, 'floor');
/** `way`: what is missing or has to stay is rounded up, what is there or moves is rounded down, as Home and the answers say it. */
function SafeFigure({ amount, way }: { amount: Dec; way: 'ceil' | 'floor' }): JSX.Element {
  return <strong>{useCovered(safeCents(amount, false, way))}</strong>;
}

export function BillsPane(): JSX.Element | null {
  const plug = usePlug();
  const open = useOpen();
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
      <Pane className={safeEnabled ? 'm-bills m-safe' : 'm-bills'} label={safeEnabled ? 'Safe money' : 'Upcoming bills'}>
        <Title>{safeEnabled ? 'Safe money' : 'Upcoming bills'}</Title>
        <div className="mb-body">
          <p className="ms-status" role="status">
            {isUnread ? unreadWords : safeEnabled ? 'Checking your safe money…' : 'Checking your bills…'}
          </p>
          {isUnread && plug.safeMoney?.retry ? (
            <button type="button" className="mb-add" onClick={() => plug.safeMoney?.retry?.()}>
              Try again
            </button>
          ) : null}
        </div>
      </Pane>
    );
  }

  const saveBill = (): void => {
    if (!who || who.as !== 'person') {
      setError('Sign in before saving a bill.');
      return;
    }
    const cleanName = name.trim();
    const stripped = amount.trim().replace(/^\$\s*/, '');
    const cleanAmount = plainly(stripped);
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
    const dueAt = Date.now() + cleanDays * DAY_MS;
    const beforeCount = list.length;
    plug.bills!.set([
      ...list,
      {
        id: '',
        name: cleanName,
        amount: cleanAmount,
        dueAt,
        dueDays: cleanDays,
      },
    ]);
    const afterRead = plug.bills!.read();
    const saved = (afterRead.is === 'known' || afterRead.is === 'old') && afterRead.value.length > beforeCount;
    if (!saved) {
      setError('Your account is still loading. Try saving again in a moment.');
      return;
    }
    setName('');
    setAmount('');
    setDays('7');
    setError(null);
    setAdding(false);
  };

  const removeBill = (id: string): void => {
    plug.bills!.set(list.filter((b) => b.id !== id));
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

  const billsContent = adding ? (
    <form
      ref={form}
      className="mb-form"
      onSubmit={(e) => {
        e.preventDefault();
        saveBill();
      }}
    >
      <label className="mb-field">
        <span>Bill</span>
        <input type="text" value={name} placeholder="Rent on the 1st" maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="mb-pair">
        <label className="mb-field">
          <span>Amount ($)</span>
          <input type="text" {...due.field} placeholder="2500" />
        </label>
        <label className="mb-field">
          <span>Due in (days)</span>
          <input type="number" min={0} max={45} value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      </div>
      {due.which}
      {error && !due.asks ? (
        <p className="mb-err" role="status">
          {error}
        </p>
      ) : null}
      <button type="submit" className="mb-save">
        {managed ? 'Save reminder' : 'Save bill'}
      </button>
    </form>
  ) : list.length === 0 ? (
    <p className="mb-empty">
      {safeEnabled
        ? 'Add a bill and its amount counts as safe money until it’s paid.'
        : 'Add bills due in the next 45 days so orders warn before putting them short.'}
    </p>
  ) : (
    <ul className="mb-list">
      {list.map((b) => {
        const left = daysLeft(b);
        return (
          <li key={b.id} className="mb-row">
            <span className="mb-name">
              <b>{b.name}</b>
              <small>{dueLabel(left)}</small>
            </span>
            <BillAmount amount={b.amount} />
            <button type="button" className="mb-del" aria-label={`Remove ${b.name}`} onClick={() => removeBill(b.id)}>
              ×
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (!safeEnabled) {
    return (
      <Pane className="m-bills" label="Upcoming bills">
        <Title
          more={
            <button
              type="button"
              className="mb-add"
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
        <div className="mb-body">
          {saveError && !adding ? (
            <p className="mb-err" role="status">
              {saveError}
            </p>
          ) : null}
          {billsContent}
        </div>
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
    <Pane className="m-bills m-safe" label="Safe money">
      <Title
        more={
          configured ? (
            <button type="button" className="mb-add" onClick={() => (editingSafe ? setEditingSafe(false) : openSafeEdit())}>
              {editingSafe ? 'Cancel' : 'Change'}
            </button>
          ) : null
        }
      >
        Safe money <ManualMark page="own-limits" what="safe money" />
      </Title>
      <div className="mb-body">
        {showSafeForm ? (
          <form
            className="mb-form ms-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveSafe();
            }}
          >
            <label className="mb-field">
              <span>Keep out of trading</span>
              <span className="ms-input">
                <em aria-hidden="true">$</em>
                <input type="text" {...apart.field} placeholder="" />
              </span>
            </label>
            {apart.which}
            {(safeErr && !apart.asks) || saveError ? (
              <p className="mb-err" role="status">
                {safeErr ?? saveError}
              </p>
            ) : null}
            <div className="ms-btns">
              <button type="submit" className="mb-save" disabled={!canSaveSafe}>
                Keep separate
              </button>
              {editingSafe && safeStatus?.explicitTarget && !pots?.length ? (
                <button
                  type="button"
                  className="mb-add"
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
          <div className="ms-summary">
            <div className="ms-head">
              <span>Must stay safe</span>
              <SafeFigure amount={safeStatus!.target!} way="ceil" />
            </div>
            {saveError ? (
              <p className="mb-err" role="status">
                {saveError}
              </p>
            ) : null}
            {safeStatus?.outsideSafe === null ? (
              <p className="ms-status" role="status">
                {safeStatus.unknownReason ?? 'The safe money outside trading is unknown right now.'}
              </p>
            ) : safeStatus?.covered ? (
              <p className="ms-status ok" role="status">
                All of it {placeWord}.
              </p>
            ) : safeStatus ? (
              <>
                <p className="ms-status warn" role="status">
                  {allShortfallInTrading && safeStatus.shortfall ? (
                    <>
                      <SafeFigure amount={safeStatus.shortfall} way="ceil" /> of it is still in trading.
                    </>
                  ) : (
                    <>
                      <SafeFigure amount={safeStatus.outsideCents ?? safeStatus.outsideSafe!} way="floor" /> {placeWord}
                      {safeStatus.shortfall ? (
                        <>
                          {' '}
                          — <SafeFigure amount={safeStatus.shortfall} way="ceil" /> short.
                        </>
                      ) : (
                        '.'
                      )}
                    </>
                  )}
                </p>
                {showTradingNote ? <p className="ms-note">Money in trading can be lost, so it never counts as safe.</p> : null}
                {safeStatus.inTransitToSafe && cmp(safeStatus.inTransitToSafe, '0') > 0 ? (
                  <p className="ms-note">
                    <SafeFigure amount={safeStatus.inTransitToSafe} way="floor" /> is already on its way out.
                  </p>
                ) : null}
                {safeStatus.moveOffer ? (
                  <div className="ms-offer">
                    <button
                      type="button"
                      className="mb-save ms-move"
                      onClick={() => open('go', { k: 'suremoney', draft: safeStatus.moveOffer!.draft }, true)}
                    >
                      Move {shortUsd(safeStatus.moveOffer.amount)} out
                    </button>
                    <small className="ms-note">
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
          <div className="ms-win" role="status">
            <p className="ms-status">{winLine.words}</p>
            {winLine.button ? (
              <button
                type="button"
                className="mb-save ms-move"
                onClick={() => open('go', { k: 'suremoney', draft: winLine.press as Extract<typeof winLine.press, { do: 'move' }> }, true)}
              >
                {winLine.button}
              </button>
            ) : null}
          </div>
        ) : null}
        {safeStatus && !editingSafe ? (
          <Pots target={safeStatus.target} billsNeed={safeStatus.billsTotal} c="mb" sub="ms-sub" field="mb-field" />
        ) : null}
        <div className="ms-sub">
          <div className="ms-sub-head">
            <span>{managed ? 'Bill reminders' : 'Upcoming bills'}</span>
            <button
              type="button"
              className="mb-add"
              onClick={() => {
                setAdding((v) => !v);
                setError(null);
              }}
            >
              {adding ? 'Cancel' : managed ? '+ Add reminder' : '+ Add bill'}
            </button>
          </div>
          {managed && !adding ? <p className="words">Review bills and reminders in Pay yourself.</p> : billsContent}
        </div>
      </div>
    </Pane>
  );
}
