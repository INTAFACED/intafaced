import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { dayHeading } from '../../../../shared/time.ts';
import { cmp, isDec } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { replayPay, type Budget } from '../../../base/payday.ts';
import { useLive } from '../../../base/use-live.ts';
import type { PastPay } from '../../../plug/payday.ts';
import { Sign, usePlug } from '../../columns/kit.tsx';
import { useAmount } from '../../columns/which-number.tsx';
import { Answer, Report } from './report.tsx';
import { Weeks } from './picture.tsx';
import { PracticePlan, useWeek } from './plan.tsx';
import { Opens } from './row.tsx';
import { NextBill, type Setup } from './setup.tsx';
import './history.css';

export default function History({ close, inline = false }: { close(): void; inline?: boolean }): JSX.Element {
  const setup = useRef<Setup['current']>(null);
  const box = useRef<HTMLDialogElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const [other, choose] = useState(false);
  const plug = usePlug();
  const here = useRef(true);
  // Closed while it still stands on the page: only then does the browser give the keyboard back to the button that opened it.
  useLayoutEffect(() => {
    if (inline) return;
    const el = box.current!;
    here.current = true;
    el.showModal();
    return () => {
      here.current = false;
      el.close();
    };
  }, [inline]);
  const week = useWeek();
  useEffect(() => {
    // The phone opens inline near the foot of Money. Bring the answer above the fixed navigation once.
    if (inline) top.current?.closest('.pd-inline')?.scrollIntoView?.({ block: 'start' });
  }, [inline]);
  const back = (
    <>
      {plug.readPayHistory ? (
        <nav aria-label="Whose trades">
          <button type="button" aria-pressed={!other} onClick={() => choose(false)}>
            My trades
          </button>
          <button type="button" aria-pressed={other} onClick={() => choose(true)}>
            Public address
          </button>
        </nav>
      ) : null}
      {other ? <Public /> : <Mine setup={setup} />}
    </>
  );
  // Somebody with a Friday or a bill comes for those. What the last weeks would have paid stands behind them.
  const body =
    week.is === 'none' ? (
      back
    ) : (
      <>
        <PracticePlan setup={setup} inline={inline} />
        <Opens
          className="pd-back"
          mark={<Sign of="chart" />}
          name="Compare"
          under="What your last 90 days would have paid, with another share or bill."
        >
          {back}
        </Opens>
      </>
    );
  if (inline)
    return (
      <div className="pd-sheet" ref={top}>
        {body}
      </div>
    );
  return (
    <dialog
      className="pd-sheet"
      aria-label="Pay yourself"
      ref={box}
      onClose={(e) => {
        if (here.current && !e.currentTarget.open) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>Pay yourself</h2>
        <button type="button" className="x" aria-label="Close" onClick={close}>
          <Sign of="shut" />
        </button>
      </header>
      {body}
    </dialog>
  );
}

function Public(): JSX.Element {
  const read = usePlug().readPayHistory!;
  const [address, type] = useState('');
  const [history, show] = useState<PastPay | null>(null);
  const [status, say] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function look() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const signal = controller.signal;
    say('Reading closed trades…');
    const value = await read(address.trim(), signal).catch(() => null);
    if (!signal.aborted) {
      show(value);
      say(value ? '' : 'Couldn’t read the full history. Check the address or try again in a minute.');
    }
  }
  return (
    <>
      {!history ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void look();
          }}
        >
          <label>
            Public Hyperliquid address
            <input
              value={address}
              placeholder="0x…"
              required
              pattern="0x[a-fA-F0-9]{40}"
              maxLength={42}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                current.current?.abort();
                say('');
                show(null);
                type(e.target.value);
              }}
            />
          </label>
          <button type="submit" className="press">
            Read trades
          </button>
        </form>
      ) : null}
      {status ? <p role="status">{status}</p> : null}
      {history ? (
        <>
          <Replay past={history} outside />
          <button type="button" className="press quiet" onClick={() => show(null)}>
            Change public address
          </button>
        </>
      ) : null}
    </>
  );
}

function Mine({ setup }: { setup: Setup }): JSX.Element {
  const plug = usePlug();
  const activity = useLive(plug.seen?.activity ?? NOT_YET);
  const positions = useLive(plug.positions);
  const fills = useLive(plug.payFills ?? plug.fills);
  const moves = useLive(plug.money?.moves ?? NOT_YET);
  if (activity.is !== 'known' || positions.is !== 'known' || fills.is !== 'known') {
    const sources = [
      ['your trades', activity.is],
      ['open positions', positions.is],
      ['fills', fills.is],
    ] as const;
    const failed = sources.find(([, state]) => state === 'unknown');
    const pending = sources.filter(([, state]) => state !== 'known');
    const words = failed
      ? 'Couldn’t read ' + failed[0] + '. Check Activity or try again.'
      : (pending.some(([, state]) => state === 'loading') ? 'Waiting for ' : 'Refreshing ') +
        pending.map(([label]) => label).join(' and ') +
        '.';
    return <Replay refreshing words={words} />;
  }
  const book = activity.value;
  if (book.uncounted) return <Replay words={book.uncounted} />;
  const now = Date.now();
  const today = Math.floor(now / DAY) * DAY;
  let from: number | null = null;
  const unknown = new Set<string>();
  for (const gap of book.untold) {
    if (!Number.isFinite(gap.at) || gap.at > now) return <Replay words="A close has no reliable date. Check Activity before replaying." />;
    if (gap.at >= today) unknown.add(gap.market);
    else if (gap.at >= today - 90 * DAY) from = Math.max(from ?? 0, (Math.floor(gap.at / DAY) + 1) * DAY);
  }
  if (from !== null && from >= today)
    return <Replay words="No complete day since the last unverified trade. Check Activity or try a public address." />;
  const gaps = [...book.gaps];
  if (from !== null)
    gaps.push('Replay starts on ' + dayHeading(from, 'UTC') + ' after an unverified close. Earlier gains and losses are excluded.');
  // A close today is outside the totals. Its unknown opening time can still block earlier Fridays.
  const open: Array<PastPay['open'][number]> = [...positions.value];
  for (const market of unknown) open.push({ market, openedAt: null });
  if (unknown.size) gaps.push('A trade closed today with an unknown opening time. All Friday payments are held in this estimate.');
  const withdrawals =
    moves.is === 'known'
      ? moves.value
          .filter((m) => m.from.where === 'trading' && m.state === 'arrived' && !m.elsewhere && !m.unread)
          .map((m) => ({ at: m.startedAt, amount: m.amount, asset: m.asset }))
      : [];
  return (
    <Replay
      past={{ from, trades: book.trades, open, fills: fills.value, withdrawals }}
      outside={false}
      setup={setup}
      gaps={gaps}
      missingMoves={moves.is !== 'known'}
    />
  );
}

const valid = (n: string) => /^\d{1,14}(?:\.\d{1,6})?$/.test(n) && isDec(n);
const DAY = 86400000;
type HistoryRead = {
  setup?: Setup;
  past: PastPay;
  outside: boolean;
  gaps?: readonly string[];
  missingMoves?: boolean;
};

function noCloses({ past, outside }: HistoryRead): string | null {
  const now = Date.now();
  const today = Math.floor(now / DAY) * DAY;
  const start = Math.max(today - 90 * DAY, Math.ceil((past.from ?? 0) / DAY) * DAY);
  if (!past.trades.some((t) => t.closedAt >= start && t.closedAt < today)) {
    const recent = past.trades.some((t) => t.closedAt >= today && t.closedAt <= now);
    const empty = !outside && !past.trades.length && past.from === null;
    if (recent) return 'Today’s trades join the replay after midnight UTC.';
    return empty ? 'You haven’t closed a trade yet, so there’s nothing to look back on.' : 'No trades closed in the days we could read.';
  }
  return null;
}

// Keep the example and its inputs mounted while the person’s own history refreshes.
function Replay(read: HistoryRead | { words: string; refreshing?: boolean }): JSX.Element {
  const [example, show] = useState(false);
  const [started, start] = useState(false);
  const words = 'words' in read ? read.words : noCloses(read);
  const ready = words === null;
  useEffect(() => {
    if (ready) start(true);
  }, [ready]);
  if (example) return <Example close={() => show(false)} />;
  if (ready && 'past' in read) return <Plan {...read} />;
  // Keep the mounted inputs during a refresh. Never keep the previous trades or estimate.
  if (started && 'words' in read && read.refreshing) return <Plan past={null} outside={false} waiting={read.words} />;
  return (
    <>
      <p role="status">{words}</p>
      <button type="button" className="press quiet" onClick={() => show(true)}>
        Try an example
      </button>
    </>
  );
}

function Example({ close }: { close(): void }): JSX.Element {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const trades = ['2400', '-1600', '650', '900', '1550'].map((result, i) => {
    const closedAt = today - (41 - i * 8) * DAY;
    return { market: 'BTC-PERP', openedAt: closedAt - 3600000, closedAt, result };
  });
  return (
    <>
      <p className="pd-example">
        Example · made-up trades and cash
        <button type="button" onClick={close}>
          Close example
        </button>
      </p>
      <Plan past={{ from: today - 42 * DAY, trades, open: [], fills: [], withdrawals: [] }} outside={false} />
    </>
  );
}

function Plan({
  past,
  outside,
  gaps = [],
  missingMoves = false,
  waiting,
  setup,
}: Omit<HistoryRead, 'past'> & ({ past: PastPay; waiting?: never } | { past: null; waiting: string })): JSX.Element {
  const ways = useLive(usePlug().money?.ways ?? NOT_YET);
  const observed =
    ways.is === 'known' ? ways.value.find((w) => w.from === 'trading' && w.to === 'spending' && w.asset === 'USDC')?.fee : null;
  const [expanded, expand] = useState(false);
  const [assumed, setFee] = useState<string | null>(null);
  const fee = assumed ?? observed ?? '1';
  const [name, rename] = useState('Rent');
  const [rent, cost] = useState('800');
  const [startingCash, set] = useState('0');
  const [day, due] = useState('1');
  const [rule, choose] = useState<Budget['rule']>('percent');
  const [amount, pay] = useState('25');
  const month = useAmount(rent, cost);
  const cash = useAmount(startingCash, set);
  const costs = useAmount(fee, setFee);
  const payday = useAmount(amount, pay, rule === 'dollars' ? {} : { counts: null });
  const asks = month.asks || cash.asks || costs.asks || payday.asks;
  const ok =
    /^[1-9]\d?$/.test(day) &&
    Number(day) <= 31 &&
    name.trim() &&
    valid(fee) &&
    valid(startingCash) &&
    valid(rent) &&
    cmp(rent, '0') > 0 &&
    valid(amount) &&
    cmp(amount, '0') > 0 &&
    (rule === 'dollars' || cmp(amount, '100') <= 0);
  const now = Date.now();
  const result = past && ok ? replayPay(past, now, { fee, startingCash, rent, rule, amount, day: Number(day) }) : null;
  return (
    <>
      <label className="pd-cost">
        What does your month cost?
        <span>
          <span aria-hidden="true">$</span>
          <input aria-label="Monthly cost in dollars" {...month.field} />
        </span>
      </label>
      {month.which}
      {gaps.length ? <p>Partial history · {gaps.join(' · ')}</p> : null}
      {!past ? (
        <p role="status">{waiting}</p>
      ) : result ? (
        <div className="pd-answer">
          <Answer name={name.trim()} result={result} outside={outside} />
          {setup ? <NextBill setup={setup} name={name.trim()} rent={rent} day={Number(day)} rule={rule} amount={amount} /> : null}
          <Weeks name={name.trim()} result={result} start={{ startingCash, rent }} />
        </div>
      ) : asks ? null : (
        <p role="alert">Check the bill, day (1–31), starting cash, fee and payday. A share can’t exceed 100%.</p>
      )}
      <p className="pd-note">
        {outside ? 'Public trades before funding. ' : ''}
        {result?.ifDueNow ? 'Bill tested as due now. ' : ''}Estimate only. Nothing moves.
      </p>
      <details className="pd-options">
        <summary>Change assumptions</summary>
        <div className="pd-grid">
          <label>
            Monthly bill
            <input maxLength={40} value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            Day of month
            <input inputMode="numeric" maxLength={2} value={day} onChange={(e) => due(e.target.value)} />
          </label>
          <label>
            Starting cash ($)
            <input {...cash.field} />
          </label>
          <label>
            Assumed fee ($)
            <input {...costs.field} />
          </label>
          <div className="pd-basis" role="group" aria-label="Friday payday">
            <button type="button" aria-pressed={rule === 'percent'} onClick={() => choose('percent')}>
              Share of gains
            </button>
            <button type="button" aria-pressed={rule === 'dollars'} onClick={() => choose('dollars')}>
              Fixed cap
            </button>
          </div>
          <label>
            {rule === 'percent' ? 'Share (%)' : 'Up to ($)'}
            <input {...payday.field} />
          </label>
        </div>
        {cash.which}
        {costs.which}
        {payday.which}
      </details>
      {!past || result ? (
        <details className="pd-evidence" onToggle={(event) => expand(event.currentTarget.open)}>
          <summary>Compare paydays and see weekly trades</summary>
          {missingMoves ? <p>Past withdrawals are unavailable.</p> : null}
          {expanded && past && result ? <Report name={name.trim()} past={past} result={result} outside={outside} /> : null}
        </details>
      ) : null}
    </>
  );
}
