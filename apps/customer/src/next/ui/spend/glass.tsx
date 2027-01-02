/** "You can spend", the first figure of Money on the laptop. */
import type { JSX } from 'react';
import { useOpen } from '../columns/kit.tsx';
import { ManualMark } from '../../base/manual-mark.tsx';
import { NOTHING_NOW, OPEN_OURS, type Said } from './said.ts';
import './spend.css';

export function GlassSpend({ said: { label, figure, whole: all, limit, parts, trading, move, openOurs } }: { said: Said }): JSX.Element {
  const open = useOpen(),
    [whole, cents] = figure.split('.');
  return (
    <div className="m-spend">
      <h2>
        {label}
        <ManualMark page="money" what="in this figure" />
      </h2>
      {all ? (
        <strong className="none">{NOTHING_NOW}</strong>
      ) : (
        <strong>
          {whole}
          {cents ? <i>{`.${cents}`}</i> : null}
        </strong>
      )}
      <p>{[limit, parts.join(', ')].filter(Boolean).join(' ') || ' '}</p>
      {move ? (
        <p className="from">
          <button type="button" onClick={() => open('', move.page)}>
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
            <button type="button" onClick={() => open('', trading.bring)}>
              Transfer from Trading
            </button>
          ) : null}
        </p>
      ) : null}
      {trading?.free ? (
        <p className="from">
          <button type="button" onClick={() => open('', trading.free!.page)}>
            {trading.free.words}
          </button>
        </p>
      ) : null}
    </div>
  );
}
