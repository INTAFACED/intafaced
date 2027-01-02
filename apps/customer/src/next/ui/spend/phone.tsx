/** "You can spend", the first figure of Money on the phone. */
import type { JSX } from 'react';
import { useOpens } from '../phone/opens.ts';
import { Lead } from '../phone/room-lead.tsx';
import { ManualMark } from '../../base/manual-mark.tsx';
import { OPEN_OURS, type Said } from './said.ts';
import './spend.css';

export function PhoneSpend({ said: { label, figure, whole: all, limit, parts, trading, move, openOurs } }: { said: Said }): JSX.Element {
  const open = useOpens(),
    [whole, cents] = (all ?? figure).split('.');
  return (
    <div className="ph-spend">
      <Lead
        label={
          <>
            {all ? 'Everything you have' : label}
            <ManualMark page="money" what="in this figure" />
          </>
        }
        figure={
          <>
            {whole}
            {cents ? <i>{`.${cents}`}</i> : null}
          </>
        }
      >
        {all ? <span>You can spend: nothing now</span> : null}
        {limit ? <span className="kept">{limit}</span> : null}
        {parts.length ? parts.map((one) => <span key={one}>{one}</span>) : limit ? null : ' '}
      </Lead>
      {move ? (
        <p className="from">
          <button type="button" onClick={() => open(move.page, -1)}>
            {move.words}
          </button>
        </p>
      ) : null}
      {openOurs ? (
        <p className="from">
          <button type="button" onClick={openOurs}>
            {OPEN_OURS}
          </button>
        </p>
      ) : null}
      {trading ? (
        <p className="from">
          {trading.words}{' '}
          {trading.bring ? (
            <button type="button" onClick={() => open(trading.bring!, -1)}>
              Transfer from Trading
            </button>
          ) : null}{' '}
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
