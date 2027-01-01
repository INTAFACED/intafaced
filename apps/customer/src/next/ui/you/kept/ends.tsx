/** The picture of how each bad day ends: what can leave until somebody acts, how long nothing leaves then, and when it is theirs again. */
import type { CSSProperties, JSX } from 'react';
import type { Offer } from '../../../plug/protected.ts';
import { cash } from '../../columns/kit.tsx';
import { Mark } from '../bits.tsx';
import { DAY, endsOf, long, type Choice } from './ends.ts';

export function Ends({ of, waits }: { of: Choice; waits: Offer['waits'] }): JSX.Element {
  const all = endsOf(of, waits),
    most = Math.max(...all.map((one) => one.rests ?? 0), 1),
    ticks = [...new Set(all.flatMap((one) => (one.rests ? [one.rests] : [])))].sort((a, b) => a - b);
  return (
    <div className="k-ends" style={{ '--most': most } as CSSProperties}>
      <header>
        <span>
          <h2>If this happens</h2>
          <span className="y-key" aria-hidden>
            <i className="got" /> withdrawals possible <i className="rests" /> withdrawals blocked <i className="held" /> yours again
          </span>
        </span>
        <span className="k-axis" aria-hidden>
          <small className="k-until">until you act</small>
          {ticks.map((at) => (
            <small key={at} style={{ '--at': at / most } as CSSProperties}>
              {long(at)}
            </small>
          ))}
        </span>
      </header>
      {all.map((one) => (
        <div
          key={one.id}
          className={`k-end ${one.rests === null ? 'bad' : ''}`}
          role="img"
          aria-label={`${one.name}. ${one.who}. ${one.all === null ? '' : `After ${long(one.all)} without them, everything can be withdrawn. `}${one.rests === null ? `It is ${one.end === 'theirs' ? 'theirs' : 'lost for good'}.` : one.rests ? `Withdrawals are blocked for ${one.end}, then it is yours again.` : 'It ends immediately.'}`}
        >
          <span className="name">
            <Mark of={one.mark} />
            <span>
              {one.name}
              <small>{one.who}</small>
            </span>
          </span>
          <span className="k-track" style={{ '--to': (one.rests ?? most) / most } as CSSProperties}>
            <i className={one.leaks ? 'leak' : 'calm'} />
            {one.leaks && of.dollarsADay !== null ? (
              <small className="k-much">
                {cash(of.dollarsADay, false, 0)} a day
                {one.all === null ? null : <b>everything after {long(one.all)}</b>}
              </small>
            ) : null}
            {one.rests === null ? (
              <i className="lost" />
            ) : one.rests ? (
              <span className="k-rest">
                {Array.from({ length: Math.ceil(one.rests / DAY) }, (_, i) => (
                  <i key={i} />
                ))}
              </span>
            ) : null}
            {one.rests === null ? null : <i className="gate" />}
            <small className="k-for">{one.end}</small>
          </span>
        </div>
      ))}
    </div>
  );
}
