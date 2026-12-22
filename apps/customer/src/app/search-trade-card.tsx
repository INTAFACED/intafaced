import './finder-trade.css';
import type { CSSProperties } from 'react';
import type { TradeCard } from './search-trade';

const TONE = { gain: ' app-gain', loss: ' app-down', flat: '' } as const;
const from = (start: number, end: number): CSSProperties => ({
  insetInlineStart: `${Math.min(start, end)}%`,
  inlineSize: `${Math.abs(end - start)}%`,
});

export function TradeFigures({ id, trade: { facts, rule, lines } }: { id: string; trade: TradeCard }) {
  const ends = rule && [rule.stop, rule.target].flatMap((end) => end ?? []).sort((a, b) => a.at - b.at);
  return (
    <span className="finder-trade__more" id={id} data-testid="finder-trade">
      <span className="finder-trade__facts">
        {facts.map(({ key, label, value, trend }) => (
          <span key={key} data-fact={key}>
            <span className="finder-trade__label">{label} </span>
            <span className={`finder-trade__value app-num${TONE[trend]}`} data-money>
              {value}
            </span>
          </span>
        ))}
      </span>
      {rule && ends ? (
        <span className="finder-trade__rule">
          <span className="finder-trade__track" aria-hidden="true">
            {rule.stop ? <span className="finder-trade__risked" style={from(rule.stop.at, rule.entry)} /> : null}
            {rule.target ? <span className="finder-trade__gained" style={from(rule.entry, rule.target.at)} /> : null}
            <span className="finder-trade__tick" style={{ insetInlineStart: `${rule.entry}%` }} />
          </span>
          <span className="finder-trade__ends app-num" data-side={ends.length > 1 || ends[0]?.at === 0 ? undefined : 'end'}>
            {ends.map(({ label }) => (
              <span key={label}>{label} </span>
            ))}
          </span>
        </span>
      ) : null}
      {lines.map((text) => (
        <span key={text} className="finder-trade__line">
          {text}{' '}
        </span>
      ))}
    </span>
  );
}
