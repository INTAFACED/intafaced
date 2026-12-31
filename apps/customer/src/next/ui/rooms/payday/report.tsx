import { useState, type JSX } from 'react';
import { dayDate, clockTime } from '../../../../shared/time.ts';
import { abs, round, cmp } from '../../../base/dec.ts';
import type { replayPay } from '../../../base/payday.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec, Time } from '../../../plug.ts';
import type { PastPay } from '../../../plug/payday.ts';
import { cash } from '../../columns/kit.tsx';

type Replay = ReturnType<typeof replayPay>;
const date = (at: Time) => dayDate(at, 'UTC');
const stamp = (at: Time) => date(at) + ' · ' + clockTime(at, 'UTC', { seconds: true });
export function Money({ n }: { n: Dec }): JSX.Element {
  return <strong>{useCovered(cash(n, false, cmp(round(n, 2, 'half-up'), n) === 0 ? 2 : 6))}</strong>;
}

function Evidence({ past, from, to, markets }: { past: PastPay; from: Time; to: Time; markets?: readonly string[] }): JSX.Element {
  const [show, set] = useState(false);
  const fills = show ? past.fills.filter((f) => f.at >= from && f.at < to && (!markets || markets.includes(f.market))) : [];
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{!show ? 'See fills' : fills.length ? `See fills · ${fills.length}` : 'No fills listed here'}</summary>
      {fills.map((f) => (
        <p key={f.id}>
          {stamp(f.at)} · {f.market} · {f.side} <span data-own="">{f.size}</span> at <Money n={f.price} />
          {f.fee !== null ? (
            <>
              {' '}
              · fee <Money n={f.fee} />
            </>
          ) : null}
        </p>
      ))}
    </details>
  );
}

export function Report({ name, past, result: r, outside }: { name: string; past: PastPay; result: Replay; outside: boolean }): JSX.Element {
  if (!r.periods.some((w) => w.closed.length))
    return <p>No closed trades in the available days. Try another account or come back after a trade closes.</p>;
  const danger = r.withdrawals.filter((w) => w.markets.length);
  return (
    <section>
      <p>
        {date(r.start)} to {date(r.today)} at midnight UTC ·{' '}
        {outside ? 'After fees, before funding. Public history omits withdrawals.' : 'Closed trades after fees and funding.'}
      </p>
      <h3>{name} · first shortfall</h3>
      {r.charges.length ? (
        <div className="pd-grid pd-both" aria-live="polite">
          <div>
            Without payday
            <br />
            {r.missed ? (
              <>
                {date(r.missed.at)} · <Money n={abs(r.missed.without)} />
              </>
            ) : (
              'None'
            )}
          </div>
          <div>
            With payday
            <br />
            {r.after ? (
              <>
                {date(r.after.at)} · <Money n={abs(r.after.withPay)} />
              </>
            ) : (
              'None'
            )}
          </div>
        </div>
      ) : (
        <p>No bill fell due here.</p>
      )}
      <p>
        Paydays would add <Money n={r.paid} /> to starting cash. Only this bill spends it. Unpaid amounts carry over.
      </p>
      {r.charges.map((c) => (
        <div className="pd-line" key={c.at}>
          <span>{date(c.at)} · after bill</span>
          <Money n={c.without} />
          <Money n={c.withPay} />
        </div>
      ))}
      {r.worst ? (
        <h3>
          Worst week from {date(r.worst.week)} · <Money n={r.worst.change} />
        </h3>
      ) : null}
      <p>
        Each Friday at midnight, take from gains above the last paid high, leaving <Money n={r.fee} /> for the assumed fee. Skip if a trade
        was open. A trade with no start date counts as open throughout. Bills follow payday, on the last day if needed.
      </p>
      <p>Estimate only. Trades stay the same. Past stops and margin are unknown. Other withdrawals don’t add to bill money.</p>
      {danger.length ? (
        <>
          <h3>Withdrawals during open trades</h3>
          {danger.map((w, i) => (
            <div key={i}>
              {stamp(w.at)} ·{' '}
              <span data-own="">
                {w.amount} {w.asset}
              </span>{' '}
              · {w.markets.join(', ')}
              <Evidence past={past} from={r.start} to={r.today} markets={w.markets} />
            </div>
          ))}
        </>
      ) : null}
      <h3>Weekly results and paydays</h3>
      {r.periods.map((w) => (
        <details key={w.at} open={w === r.worst}>
          <summary>
            {date(w.week)} – {date(w.at)} · <Money n={w.change} />{' '}
            {w.held.length ? (
              <>
                {' '}
                · held <Money n={w.offer} /> ({w.held.join(', ')})
              </>
            ) : w.friday ? (
              <>
                {' '}
                · paid <Money n={w.pay} />
              </>
            ) : (
              ' · so far'
            )}
          </summary>
          {w.closed.map((t, i) => (
            <div key={i}>
              {stamp(t.closedAt)} · {t.market} <Money n={t.result} />
              <Evidence past={past} from={t.openedAt} to={t.closedAt + 1} markets={[t.market]} />
            </div>
          ))}
          {!w.closed.length ? <p>No trades closed.</p> : null}
        </details>
      ))}
    </section>
  );
}
