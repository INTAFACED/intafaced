import { useEffect, useRef, useState, type JSX } from 'react';
import { cmp, isDec } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { replayPay, type Budget } from '../../../base/payday.ts';
import { useLive } from '../../../base/use-live.ts';
import type { PastPay } from '../../../plug/payday.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Report } from './report.tsx';
import { PracticePlan } from './plan.tsx';
import './history.css';

export default function History({ close, inline = false }: { close(): void; inline?: boolean }): JSX.Element {
  const box = useRef<HTMLDialogElement>(null);
  const [other, choose] = useState(false);
  const plug = usePlug();
  useEffect(() => {
    if (inline) return;
    const el = box.current!;
    el.showModal();
    return () => el.close();
  }, [inline]);
  const body = (
    <>
      <p>Replay up to 90 days of trading against one monthly bill. Nothing moves.</p>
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
      {other ? (
        <Public />
      ) : (
        <>
          <Mine />
          <PracticePlan />
        </>
      )}
    </>
  );
  if (inline) return <div className="pd-sheet">{body}</div>;
  return (
    <dialog
      className="pd-sheet"
      aria-label="Pay yourself"
      ref={box}
      onClose={(e) => {
        if (!e.currentTarget.open) close();
      }}
      onCancel={close}
    >
      <header>
        <h2>Pay yourself</h2>
        <button type="button" onClick={close}>
          Close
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
        <button type="submit">Read trades</button>
      </form>
      <p role="status">{status}</p>
      {history ? <Plan past={history} outside /> : null}
    </>
  );
}

function Mine(): JSX.Element {
  const plug = usePlug();
  const activity = useLive(plug.seen?.activity ?? NOT_YET);
  const positions = useLive(plug.positions);
  const fills = useLive(plug.payFills ?? plug.fills);
  const moves = useLive(plug.money?.moves ?? NOT_YET);
  if (activity.is !== 'known' || positions.is !== 'known' || fills.is !== 'known')
    return <p role="status">Waiting for current trades and fills. You can also try a public address.</p>;
  const book = activity.value;
  if (book.uncounted || book.untold.length)
    return <p>{book.uncounted || 'Some closed trades are missing. Try again when Activity is up to date.'}</p>;
  const withdrawals =
    moves.is === 'known'
      ? moves.value
          .filter((m) => m.from.where === 'trading' && m.state === 'arrived' && !m.elsewhere && !m.unread)
          .map((m) => ({ at: m.startedAt, amount: m.amount, asset: m.asset }))
      : [];
  return (
    <>
      {book.gaps.length ? <p>Partial history · {book.gaps.join(' · ')}</p> : null}
      {moves.is !== 'known' ? <p>Past withdrawals are unavailable.</p> : null}
      <Plan past={{ from: null, trades: book.trades, open: positions.value, fills: fills.value, withdrawals }} outside={false} />
    </>
  );
}

const valid = (n: string) => /^\d{1,14}(?:\.\d{1,6})?$/.test(n) && isDec(n);
function Plan({ past, outside }: { past: PastPay; outside: boolean }): JSX.Element {
  const ways = useLive(usePlug().money?.ways ?? NOT_YET);
  const observed =
    ways.is === 'known' ? ways.value.find((w) => w.from === 'trading' && w.to === 'spending' && w.asset === 'USDC')?.fee : null;
  const [assumed, setFee] = useState<string | null>(null);
  const fee = assumed ?? observed ?? '1';
  const [name, rename] = useState('Rent');
  const [rent, cost] = useState('');
  const [startingCash, set] = useState('');
  const [day, due] = useState('1');
  const [rule, choose] = useState<Budget['rule']>('percent');
  const [amount, pay] = useState('25');
  const ok =
    name.trim() &&
    valid(fee) &&
    valid(startingCash) &&
    valid(rent) &&
    cmp(rent, '0') > 0 &&
    valid(amount) &&
    cmp(amount, '0') > 0 &&
    (rule === 'dollars' || cmp(amount, '100') <= 0);
  return (
    <>
      <p>Enter your monthly bill and how much you had set aside at the start.</p>
      <div className="pd-grid">
        <label>
          Monthly bill
          <input maxLength={40} value={name} onChange={(e) => rename(e.target.value)} />
        </label>
        <label>
          Amount ($)
          <input inputMode="decimal" value={rent} onChange={(e) => cost(e.target.value)} />
        </label>
        <label>
          Due each month
          <select value={day} onChange={(e) => due(e.target.value)}>
            {Array.from({ length: 31 }, (_, i) => (
              <option key={i} value={i + 1}>
                Day {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          Starting cash ($)
          <input inputMode="decimal" value={startingCash} onChange={(e) => set(e.target.value)} />
        </label>
        <label>
          Every Friday
          <select value={rule} onChange={(e) => choose(e.target.value === 'dollars' ? 'dollars' : 'percent')}>
            <option value="percent">Share of gains</option>
            <option value="dollars">Fixed cap</option>
          </select>
        </label>
        <label>
          {rule === 'percent' ? 'Share (%)' : 'Up to ($)'}
          <input inputMode="decimal" value={amount} onChange={(e) => pay(e.target.value)} />
        </label>
        <label>
          Assumed fee ($)
          <input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
      </div>
      {!rent || !startingCash ? (
        <p>Enter the bill and your starting cash, even if it was zero.</p>
      ) : ok ? (
        <Report
          name={name.trim()}
          past={past}
          result={replayPay(past, Date.now(), { fee, startingCash, rent, rule, amount, day: Number(day) })}
          outside={outside}
        />
      ) : (
        <p role="alert">Name a bill and enter positive amounts. Cash and fees can be zero. A share can’t exceed 100%.</p>
      )}
    </>
  );
}
