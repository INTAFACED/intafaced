import type { Dispatch } from 'react';
import type { Action, Entry } from './state';
import { words } from './words';

interface Props {
  entry: Entry;
  open: boolean;
  first: boolean;
  last: boolean;
  send: Dispatch<Action>;
}

/** One entry: its name opens it, and the buttons beside it move, pin or hide it. Each button says which entry it means. */
export function Row({ entry, open, first, last, send }: Props) {
  const state = [entry.pinned ? words.pinned : null, entry.hidden ? words.hidden : null].filter((word) => word !== null);
  return (
    <li className="rh-45-row" data-open={open || undefined} data-hidden={entry.hidden || undefined}>
      <button
        type="button"
        className="rh-45-name"
        aria-expanded={open}
        aria-controls={open ? `rh-45-${entry.id}` : undefined}
        onClick={() => send(open ? { do: 'close' } : { do: 'open', id: entry.id })}
      >
        <span dir="auto">{entry.name}</span>
        {state.length > 0 ? <small>{state.join(', ')}</small> : null}
      </button>
      <span className="rh-45-acts">
        <button
          type="button"
          disabled={first}
          aria-label={`${words.up}: ${entry.name}`}
          onClick={() => send({ do: 'move', id: entry.id, by: -1 })}
        >
          ↑
        </button>
        <button
          type="button"
          disabled={last}
          aria-label={`${words.down}: ${entry.name}`}
          onClick={() => send({ do: 'move', id: entry.id, by: 1 })}
        >
          ↓
        </button>
        <button
          type="button"
          aria-pressed={entry.pinned}
          aria-label={`${words.pinned}: ${entry.name}`}
          onClick={() => send({ do: 'pin', id: entry.id })}
        >
          {words.pinned}
        </button>
        <button
          type="button"
          aria-pressed={entry.hidden}
          aria-label={`${words.hidden}: ${entry.name}`}
          onClick={() => send({ do: 'hide', id: entry.id })}
        >
          {words.hidden}
        </button>
      </span>
    </li>
  );
}
