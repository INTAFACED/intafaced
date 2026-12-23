import { useReducer } from 'react';
import { List } from './List';
import { Panel } from './Panel';
import { EMPTY, reduce, type State } from './state';
import { words } from './words';
import './room.css';

export type Read = { is: 'reading' } | { is: 'failed' } | { is: 'known'; state: State };

/** Groups: loading, failed and empty each say so. */
export default function Room09({ read }: { read: Read }) {
  return (
    <section className="rh-09" aria-labelledby="rh-09-title">
      <h2 id="rh-09-title">{words.title}</h2>
      <p>{words.about}</p>
      {read.is === 'reading' ? <p role="status">{words.reading}</p> : null}
      {read.is === 'failed' ? <p role="alert">{words.failed}</p> : null}
      {read.is === 'known' ? <Known start={read.state} /> : null}
    </section>
  );
}

function Known({ start }: { start: State }) {
  const [state, send] = useReducer(reduce, { ...EMPTY, ...start });
  const open = state.entries.find((entry) => entry.id === state.open);
  return (
    <div className="rh-09-body">
      <List state={state} send={send} />
      {open ? <Panel key={open.id} entry={open} send={send} /> : null}
    </div>
  );
}
