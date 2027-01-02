/** Where somebody writes their checklist. It stands in a window of the desk, and on Home and the phone as a page. */
import { useMemo, useState, type JSX } from 'react';
import {
  checklistOf,
  LINE_LONGEST,
  LINES_MOST,
  readChecklist,
  STARTERS,
  withLine,
  withoutLine,
  type Checklist,
} from '../../base/checklist.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import { lineSaid } from '../../speech/app/jsx.ts';
import { Sign, usePlug } from './kit.tsx';
import { Head } from './pieces.tsx';
import './checklist.css';

export function ChecklistEdit({ plug }: { plug: Plug }): JSX.Element | null {
  const store = useMemo(() => checklistOf(plug), [plug]),
    now = useLive(store ?? NOT_YET),
    list = readChecklist('value' in now ? now.value : null),
    [typed, type] = useState(''),
    [wrong, say] = useState<string | null>(null);
  if (!store) return null;
  const keep = (next: Checklist | string): void => {
      say(typeof next === 'string' ? next : null);
      if (typeof next === 'string') return;
      store.set(next);
      type('');
    },
    left = STARTERS.filter((one) => !list.lines.some((line) => line.toLowerCase() === lineSaid(one).toLowerCase()));
  return (
    <div className="ck-edit">
      <p>Shown in the review of each order that adds risk. Never for a close, a stop loss or a cancel.</p>
      {list.lines.length ? (
        <ol>
          {list.lines.map((line) => (
            <li key={line}>
              <span translate="no">{line}</span>
              <button type="button" aria-label={`Remove ${line}`} onClick={() => keep(withoutLine(list, line))}>
                ×
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {list.lines.length < LINES_MOST ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              keep(withLine(list, typed));
            }}
          >
            <input
              type="text"
              aria-label="New line"
              placeholder="What to check"
              value={typed}
              maxLength={LINE_LONGEST}
              onChange={(e) => {
                say(null);
                type(e.target.value);
              }}
            />
            <button type="submit">Add</button>
          </form>
          {list.lines.length < 3 && left.length ? (
            <div className="ck-few">
              {left.map((one) => (
                <button key={one} type="button" onClick={() => keep(withLine(list, lineSaid(one)))}>
                  + {one}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <p>{`${LINES_MOST} lines is the most.`}</p>
      )}
      {wrong ? (
        <p className="ck-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
      {list.lines.length ? (
        <label className="ck-holds">
          <span>
            <b>Hold the order until all are ticked</b>
            <small>{list.holds ? 'One-click orders that add risk open their review.' : 'Off: the list only reminds.'}</small>
          </span>
          <input type="checkbox" checked={list.holds} onChange={(e) => keep({ ...list, holds: e.target.checked })} />
        </label>
      ) : null}
    </div>
  );
}
export const ChecklistPage = (): JSX.Element => (
  <>
    <Head face={<Sign of="check" />} name="Checklist" />
    <div className="body">
      <ChecklistEdit plug={usePlug()} />
    </div>
  </>
);
