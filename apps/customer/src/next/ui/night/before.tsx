/** Before a verdict is possible, show only what has actually arrived. */
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { chartValue } from '../../../shared/chart-value';
import type { History, Pending } from '../../night';
import { parse, shortName } from '../../night/sums';
import { Coin } from './art';
import { cash, dayOf, price } from './say';

export function Reading({ pending }: { pending: readonly Pending[] | null }) {
  const rows = [...(pending ?? [])].sort((a, b) => (parse(a.value) > parse(b.value) ? -1 : 1));
  const first = rows[0];
  if (!first)
    return (
      <section className="picture first-look" role="status">
        <div className="signal" aria-hidden="true">
          <i />
        </div>
        <p>Waiting for the account, orders and trading permissions.</p>
      </section>
    );
  const top = chartValue(first.value) || 1;
  return (
    <>
      <section className="picture preview" aria-label="Positions found, still checking stops">
        <div className="section-head">
          <h3>Positions found</h3>
          {rows.length}
        </div>
        <div className="bars" aria-hidden="true">
          {rows.slice(0, 9).map((r) => (
            <div key={r.market}>
              <i className={r.side === 'long' ? 'up' : 'dn'} style={{ '--portion': chartValue(r.value) / top } as CSSProperties}>
                <b>
                  {r.side === 'long' ? '↑' : '↓'} <span>{cash(r.value)}</span>
                </b>
              </i>
              <small>{shortName(r.market)}</small>
            </div>
          ))}
        </div>
        <div className="between">
          <b>Checking market stops…</b>
          {rows.length > 9 ? 'Largest nine' : 'By open value'}
        </div>
      </section>
      <section id="ledger" className="separator">
        <div className="section-head">
          <h3>Positions · {rows.length}</h3>First reading
        </div>
        {rows.map((r) => (
          <div key={r.market} className="pending">
            <Coin name={shortName(r.market)} />
            <b>{shortName(r.market)}</b>
            <span>{r.side}</span>
            <span>{cash(r.value)}</span>
            <span className="dim">Checking stop…</span>
          </div>
        ))}
      </section>
    </>
  );
}

/** A single market for reference. It says nothing about the account. */
export function Empty({ history }: { history: History | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !history) return;
    const values = history.prices.map(chartValue);
    const hi = Math.max(...values),
      lo = Math.min(...values);
    const draw = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      const g = el.getContext('2d');
      if (!g || !w || !h) return;
      el.width = w * 2;
      el.height = h * 2;
      g.scale(2, 2);
      const path = new Path2D();
      const y = (x: number) => 16 + ((h - 32) * (hi - x)) / (hi - lo || 1);
      values.forEach((v, i) => path.lineTo(5 + ((w - 10) * i) / (values.length - 1), y(v)));
      const last = y(values.at(-1)!);
      g.strokeStyle = '#ecf4ef99';
      g.lineWidth = 1.25;
      g.stroke(path);
      path.lineTo(w - 5, h);
      path.lineTo(5, h);
      path.closePath();
      const wash = g.createLinearGradient(0, 0, 0, h);
      wash.addColorStop(0, '#c8ebe52e');
      wash.addColorStop(1, '#c8ebe500');
      g.fillStyle = wash;
      g.fill(path);
      g.shadowBlur = 16;
      g.shadowColor = 'white';
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(w - 5, last, 3.5, 0, Math.PI * 2);
      g.fill();
    };
    const eye = new ResizeObserver(draw);
    eye.observe(el);
    draw();
    return () => eye.disconnect();
  }, [history]);
  return (
    <section className="picture preview">
      <div className="section-head">
        <h3>Bitcoin · Hourly closes</h3>Market only
      </div>
      {history ? (
        <>
          <div className="stretch">
            <canvas
              ref={ref}
              role="img"
              aria-label={`Bitcoin from ${price(history.prices[0]!)} to ${price(history.prices.at(-1)!)}. No position here.`}
            />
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
        <p className="waiting">No market history available. There’s no position to replay.</p>
      )}
    </section>
  );
}
