import { nearest } from '../../../base/cents.ts';
import { useState, type JSX } from 'react';
import { dayDate, dayHeading, clockTime } from '../../../../shared/time.ts';
import { abs, cmp, round, sub } from '../../../base/dec.ts';
import type { replayPay } from '../../../base/payday.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec, Time } from '../../../plug.ts';
import type { PastPay } from '../../../plug/payday.ts';
import { useKnown, usePlug, waitsAt } from '../../columns/kit.tsx';
import { useAsset } from '../../columns/pieces.tsx';
import { cash } from '../../columns/figure.ts';

type Replay = ReturnType<typeof replayPay>;
const date = (at: Time) => dayDate(at, 'UTC');
const stamp = (at: Time) => date(at) + ' · ' + clockTime(at, 'UTC', { seconds: true });
// A real review shows every unit that can go. The historical estimate below reads in cents.
export function ReviewMoney({ n }: { n: Dec }): JSX.Element {
  return <strong>{useCovered(cash(n, false, cmp(nearest(n), n) === 0 ? 2 : 6))}</strong>;
}
function Money({ n }: { n: Dec }): JSX.Element {
  const tiny = cmp(n, '0') !== 0 && cmp(abs(n), '0.01') < 0;
  return <strong>{useCovered(tiny ? (cmp(n, '0') < 0 ? 'loss under one cent' : 'under one cent') : cash(n))}</strong>;
}

function Coin({ market }: { market: string }): JSX.Element {
  const asset = useAsset(market);
  const m = useKnown(usePlug().markets)?.find((item) => item.id === market);
  return <>{asset?.name ?? m?.name ?? asset?.symbol ?? m?.base ?? market.replace(/^.*:/, '').replace(/-.*$/, '')}</>;
}
function Coins({ markets }: { markets: string[] }): JSX.Element {
  return (
    <>
      {markets.map((m, i) => (
        <span key={m}>
          {i ? ', ' : ''}
          <Coin market={m} />
        </span>
      ))}
    </>
  );
}
function Price({ market, price }: { market: string; price: Dec }): JSX.Element {
  const m = useKnown(usePlug().markets)?.find((item) => item.id === market);
  return m ? <span data-own="">{waitsAt(m, price)}</span> : <Money n={price} />;
}

export function Dollars({ n }: { n: Dec }): JSX.Element {
  const whole = cmp(round(n, 0, 'half-up'), n) === 0;
  const text = useCovered(cash(n, false, whole ? 0 : 2));
  return !whole && cmp(abs(n), '0.01') < 0 ? <Money n={n} /> : <strong>{text}</strong>;
}

export function Answer({ name, result: r, outside }: { name: string; result: Replay; outside: boolean }): JSX.Element {
  const closest = r.charges.reduce<(typeof r.charges)[number] | null>(
    (low, bill) => (!low || cmp(bill.withPay, low.withPay) < 0 ? bill : low),
    null,
  );
  const balance = r.after?.withPay ?? r.ifDueNow?.withPay ?? closest!.withPay;
  const short = cmp(balance, '0') < 0;
  const atBill = r.after ?? r.charges.at(-1);
  const onTime = atBill ? sub(atBill.withPay, atBill.without) : r.paid;
  const later = sub(r.paid, onTime);
  const lost = cmp(r.net, '0') < 0;
  const who = outside ? 'they' : 'you';
  return (
    <div className="pd-verdict" aria-live="polite">
      <h3>
        {name}{' '}
        {short && r.paydays === 0 ? (
          'wouldn’t have been covered'
        ) : short ? (
          <>
            would have been <Dollars n={abs(balance)} /> short{r.after ? ' on ' + dayHeading(r.after.at, 'UTC') : ''}
          </>
        ) : closest && r.charges.length > 1 ? (
          <>
            would have been covered {r.charges.length === 2 ? 'both times' : 'all ' + r.charges.length + ' times'}. The closest was{' '}
            <Dollars n={closest.withPay} />, on {dayHeading(closest.at, 'UTC')}
          </>
        ) : (
          <>
            would have been covered, with <Dollars n={balance} /> left
          </>
        )}
        .
      </h3>
      <p>
        In {r.days === 1 ? 'one day' : 'these ' + r.days + ' days'} {who}{' '}
        {cmp(r.net, '0') === 0 ? (
          'broke even'
        ) : (
          <>
            {lost ? 'lost' : 'gained'} <Dollars n={abs(r.net)} />
          </>
        )}
        {atBill && cmp(later, '0') > 0 ? (
          <>
            . By {dayHeading(atBill.at, 'UTC')}, paydays would have added <Dollars n={onTime} />. Another <Dollars n={later} /> came later.
          </>
        ) : r.paydays ? (
          <>
            {' '}
            and could have set aside <Dollars n={r.paid} /> in {r.paydays} {r.paydays === 1 ? 'payday' : 'paydays'}.
          </>
        ) : lost && r.periods.every((w) => cmp(w.change, '0') <= 0) ? (
          ', so there was no payday.'
        ) : (
          '. There was no payday.'
        )}
      </p>
      {short && r.needed !== null ? (
        <p>
          At {r.share}%, one month would need at least <Dollars n={r.needed} /> in new gains above the last high.
        </p>
      ) : null}
    </div>
  );
}

function Evidence({ past, from, to, markets }: { past: PastPay; from: Time; to: Time; markets?: readonly string[] }): JSX.Element {
  const [show, set] = useState(false);
  const fills = show ? past.fills.filter((f) => f.at >= from && f.at < to && (!markets || markets.includes(f.market))) : [];
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{!show ? 'See fills' : fills.length ? `See fills · ${fills.length}` : 'No fills listed here'}</summary>
      {fills.map((f) => (
        <p key={f.id}>
          {stamp(f.at)} · <Coin market={f.market} /> · {f.side} <span data-own="">{f.size}</span> at{' '}
          <Price market={f.market} price={f.price} />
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
      <h3>
        {name} · {r.ifDueNow ? 'if due now' : 'first shortfall'}
      </h3>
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
        <div className="pd-grid pd-both">
          <div>
            Without payday
            <br />
            <Money n={r.ifDueNow!.without} />
          </div>
          <div>
            With payday
            <br />
            <Money n={r.ifDueNow!.withPay} />
          </div>
        </div>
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
                {w.asset === 'USDC' ? (
                  <Money n={w.amount} />
                ) : (
                  <>
                    {w.amount} {w.asset}
                  </>
                )}
              </span>{' '}
              · <Coins markets={w.markets} />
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
                · held <Money n={w.offer} /> (<Coins markets={w.held} />)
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
              {stamp(t.closedAt)} · <Coin market={t.market} /> <Money n={t.result} />
              <Evidence past={past} from={t.openedAt} to={t.closedAt + 1} markets={[t.market]} />
            </div>
          ))}
          {!w.closed.length ? <p>No trades closed.</p> : null}
        </details>
      ))}
    </section>
  );
}
