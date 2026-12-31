/** What can leave them, on the phone: one under the other. */
import type { JSX } from 'react';
import type { LimitsPart } from '../../../plug/rooms/limits.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Daily, Off, Open, TELLS } from './parts.tsx';
import './limits.css';

const head = (words: string): JSX.Element => (
  <div className="ttl">
    <h2>{words}</h2>
  </div>
);
export function LimitsPhone({ engine, door }: ScreenProps<LimitsPart>): JSX.Element {
  const visitor = useKnown(usePlug().who)?.as === 'visitor';
  if (visitor)
    return (
      <Pane className="lm-pane" label="What can leave">
        <p className="rk-note">{TELLS}</p>
        <button type="button" className="press" onClick={door}>
          Sign in
        </button>
      </Pane>
    );
  return (
    <>
      <Pane className="lm-pane" label="In one day">
        <Daily engine={engine} head={head} />
      </Pane>
      <Pane className="lm-pane" label="What can still go">
        <Open engine={engine} head={head} />
      </Pane>
      <Pane className="lm-pane" label="Stop new payments">
        <Off engine={engine} head={head} />
      </Pane>
    </>
  );
}
