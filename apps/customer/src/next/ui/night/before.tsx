import { chartValue } from '../../../shared/chart-value';
import { stopNoun } from '../../base/stop-words.ts';
import type { History, Pending } from '../../night';
import { parse, shortName } from '../../night/sums';
import { Prices } from './prices';
import { cash, dayOf, price } from './say';

export function Reading({ pending }: { pending: readonly Pending[] | null }) {
  if (!pending?.length)
    return (
      <p className="waiting" role="status">
        Waiting for the account, orders and trading permissions.
      </p>
    );
  return (
    <section id="ledger" aria-label="Positions found, still checking auto-sell and auto-close">
      <div className="section-head">
        <h3>Positions · {pending.length}</h3>First reading
      </div>
      {[...pending]
        .sort((a, b) => (parse(a.value) > parse(b.value) ? -1 : 1))
        .map((r) => (
          <div key={r.market} className="pending">
            <b title={r.market}>{shortName(r.market)}</b>
            <span className={r.side === 'long' ? 'up' : 'dn'}>{r.side}</span>
            <span>{cash(r.value)}</span>
            <span className="dim">Checking {stopNoun(r.side)}…</span>
          </div>
        ))}
    </section>
  );
}

export function Empty({ history }: { history: History | 'reading' | null }) {
  return (
    <section className="preview">
      <div className="section-head">
        <h3>Bitcoin · Hourly closes</h3>Market only
      </div>
      {history !== null && history !== 'reading' ? (
        <>
          <div
            className="stretch"
            role="img"
            aria-label={`Bitcoin from ${price(history.prices[0]!)} to ${price(history.prices.at(-1)!)}. No position here.`}
          >
            <Prices values={history.prices.map(chartValue)} />
          </div>
          <div className="between">
            <span>
              {dayOf(history.first)} – {dayOf(history.last)}
            </span>
            <span>
              Last close <b>{price(history.prices.at(-1)!)}</b>
            </span>
          </div>
        </>
      ) : (
        <p className="waiting" role="status">
          {history === 'reading' ? 'Reading past prices…' : 'No market history available. There’s no position to replay.'}
        </p>
      )}
    </section>
  );
}
