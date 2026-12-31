/** "You can spend", the first figure of Money on the phone. */
import type { JSX } from 'react';
import { useOpens } from '../phone/opens.ts';
import { Lead } from '../phone/room-lead.tsx';
import type { Said } from './said.ts';
import './spend.css';

export function PhoneSpend({ said: { label, figure, limit, parts, trading } }: { said: Said }): JSX.Element {
  const open = useOpens(),
    lines = limit ? [limit, ...parts] : parts,
    [whole, cents] = figure.split('.');
  return (
    <div className="ph-spend">
      <Lead
        label={label}
        figure={
          <>
            {whole}
            {cents ? <i>{`.${cents}`}</i> : null}
          </>
        }
      >
        {lines.length ? lines.map((one) => <span key={one}>{one}</span>) : ' '}
      </Lead>
      {trading ? (
        <p className="from">
          {trading.words}
          {trading.bring ? (
            <button type="button" onClick={() => open(trading.bring!, -1)}>
              Bring it over
            </button>
          ) : null}
          {trading.free ? (
            <button type="button" onClick={() => open(trading.free!.page, -1)}>
              {trading.free.words}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
