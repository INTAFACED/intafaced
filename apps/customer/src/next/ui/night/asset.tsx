// A selected position uses exactly the same prices as its row, plus the engine's nightly extremes.
import { coinFullName } from '../../../shared/coin-names';
import type { NightRow, Nights } from '../../night/answer';
import { shortName, type Dec } from '../../night/sums';
import { Icon } from './art';
import { Prices } from './prices';
import { cash, change, dayOf, minus, price, quantity, stopWord, tone, way } from './say';

interface Props {
  row: NightRow;
  nights: Nights | null;
  pick(day: number): void;
  repair?: Dec | null;
}
export function Asset({ row: r, nights, pick, repair }: Props) {
  const name = shortName(r.market);
  const prices = nights?.day[r.market];
  const far = nights?.far[r.market];
  return (
    <section className="asset">
      <div className="quote">
        <b title={coinFullName(name) ?? name}>{r.market}</b>
        <span className={r.side === 'long' ? 'up' : 'dn'}>
          {r.side === 'long' ? 'Long' : 'Short'} {r.leverage}×
        </span>
        <b className="last">{price(r.mark)}</b>
        <span className={tone(r.change24h)}>
          {change(r.change24h)} <small>24h</small>
        </span>
        {prices && prices.length > 1 && <small>Hourly closes · dashed mark</small>}
      </div>
      {prices && prices.length > 1 && (
        <div className="stretch">
          <Prices values={prices} mark={r.mark} />
        </div>
      )}
      <div className="asset-info">
        <div className="kv">
          <span>Size</span>
          <b>
            {quantity(r.size)} {name}
          </b>
        </div>
        <div className="kv">
          <span>Entry</span>
          <b>{price(r.entry)}</b>
        </div>
        <div className="kv">
          <span>Open value</span>
          <b>{cash(r.value)}</b>
        </div>
        <div className="kv">
          <span>Open P&amp;L</span>
          <b className={tone(r.gain)}>{cash(r.gain, true)}</b>
        </div>
        <div className="kv">
          <span>Funding until you’re back</span>
          <b className={tone(minus(r.hold))}>{cash(minus(r.hold), true)}</b>
        </div>
        {r.missing && (
          <div className="kv">
            <span>Stop check</span>
            <b className="amber">{r.missing === 'small stop' ? way(r.covers) + ' covered' : stopWord(r.missing)}</b>
          </div>
        )}
        {r.stop !== null && (
          <div className="kv">
            <span>Stop · {way(r.toStop)} away</span>
            <b>{price(r.stop)}</b>
          </div>
        )}
        {repair != null && (
          <div className="kv">
            <span>Suggested stop</span>
            <b className="amber">{price(repair)}</b>
          </div>
        )}
        {r.ring !== null && (
          <div className="kv">
            <span>
              {r.ring.set ? 'Ring set' : 'Possible ring'} · {cash(r.ring.cost, true, 'cents')} from now
            </span>
            <b>{price(r.ring.price)}</b>
          </div>
        )}
        <div className="kv">
          <span>Forced close{r.room !== null && ' · ' + way(r.room) + ' away'}</span>
          <b>{r.forced === null ? 'Unavailable' : price(r.forced)}</b>
        </div>
      </div>
      {nights && far && far.length > 0 && (
        <div className="reach">
          <div className="section-head">
            <h3>
              {r.side === 'long' ? 'Lowest' : 'Highest'} price by {nights.noun}
            </h3>
            <small>Replay only</small>
          </div>
          <div className="days">
            {nights.nights.map(({ day, events }, i) => {
              const hit = events.filter((e) => e.market === r.market);
              return (
                <button type="button" key={day} onClick={() => pick(day)}>
                  <span>{dayOf(day)}</span>
                  <b>{price(far[i] ?? null)}</b>
                  <span className="amber">{hit.map((e) => (e.what === 'forced' ? 'Forced close' : e.what)).join(', ')}</span>
                  <Icon of="right" size={13} />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
