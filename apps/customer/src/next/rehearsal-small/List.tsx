import { useRef, type Dispatch, type KeyboardEvent } from 'react';
import { Row } from './Row';
import { emptyWords, visible, type Action, type State } from './state';
import { words } from './words';

/** The list with its search box. The arrow keys walk through the names, Home and End go to the first and the last. */
export function List({ state, send }: { state: State; send: Dispatch<Action> }) {
  const list = useRef<HTMLUListElement>(null);
  const shown = visible(state);
  const walk = (event: KeyboardEvent<HTMLUListElement>) => {
    const names = [...(list.current?.querySelectorAll<HTMLButtonElement>('.rh-01-name') ?? [])];
    const at = names.findIndex((name) => name === document.activeElement);
    if (at < 0) return;
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: names.length - 1 }[event.key];
    const name = to === undefined ? undefined : names[to];
    if (!name) return;
    event.preventDefault();
    name.focus();
  };
  return (
    <>
      <label className="rh-01-search">
        <span>{words.search}</span>
        <input type="search" value={state.query} onChange={(event) => send({ do: 'type', query: event.target.value })} />
      </label>
      <label className="rh-01-hidden">
        <input type="checkbox" checked={state.showHidden} onChange={(event) => send({ do: 'show-hidden', yes: event.target.checked })} />
        <span>{words.showHidden}</span>
      </label>
      {shown.length === 0 ? (
        <p role="status">{emptyWords(state)}</p>
      ) : (
        <ul ref={list} className="rh-01-list" onKeyDown={walk}>
          {shown.map((entry, at) => (
            <Row
              key={entry.id}
              entry={entry}
              open={state.open === entry.id}
              first={shown[at - 1]?.pinned !== entry.pinned}
              last={shown[at + 1]?.pinned !== entry.pinned}
              send={send}
            />
          ))}
        </ul>
      )}
    </>
  );
}
