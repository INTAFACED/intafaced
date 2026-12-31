/** How a leader trades, the same wherever somebody thinks of paying them: what came of it, over which time, and the way to every trade. */
import type { Trading } from '@intafaced/get-paid-contract';
import type { JSX } from 'react';
import { useRecordPage } from './record-page.ts';
import { tradingSays } from './trading-says.ts';
import './trades.css';

/** The sum stands out in the line that it is part of. */
const SUM = /(\$[\d,.]*\d)/;

export function Trades({ trading }: { trading: Trading }): JSX.Element {
  const { head, more } = tradingSays(trading),
    whole = useRecordPage(trading.record),
    says = (
      <span>
        <b>{head.split(SUM).map((part) => (SUM.test(part) ? <strong key={part}>{part}</strong> : part))}</b>
        <small>{more}</small>
      </span>
    );
  if (whole === null) return <div className="gp-trades">{says}</div>;
  return (
    <a className="gp-trades" href={whole} target="_blank" rel="noreferrer">
      {says}
      <em>
        See every trade
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="M4.5 2.5 8 6l-3.5 3.5" />
        </svg>
      </em>
    </a>
  );
}
