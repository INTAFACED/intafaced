import { useState, type Dispatch } from 'react';
import { LONGEST, nameOf, type Action, type Entry } from './state';
import { words } from './words';

/** The open entry: its name can be changed, and leaving the box keeps the old name when nothing was typed. */
export function Panel({ entry, send }: { entry: Entry; send: Dispatch<Action> }) {
  const [typed, setTyped] = useState(entry.name);
  const keep = () => {
    const name = nameOf(typed, entry.name);
    setTyped(name);
    if (name !== entry.name) send({ do: 'rename', id: entry.id, name });
  };
  return (
    <section id={`rh-49-${entry.id}`} className="rh-49-panel" aria-label={entry.name}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          keep();
        }}
      >
        <label>
          <span>{words.name}</span>
          <input dir="auto" maxLength={LONGEST} value={typed} onChange={(event) => setTyped(event.target.value)} onBlur={keep} />
        </label>
      </form>
      <button type="button" onClick={() => send({ do: 'close' })}>
        {words.close}
      </button>
    </section>
  );
}
