/** What can leave them, on the laptop: the day beside everything that can still go. */
import type { JSX } from 'react';
import type { LimitsPart } from '../../../plug/rooms/limits.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Daily, Off, Open, TELLS } from './parts.tsx';
import './limits.css';

const head = (words: string): JSX.Element => <Title>{words}</Title>;
export function Limits({ engine, door }: ScreenProps<LimitsPart>): JSX.Element {
  const visitor = useKnown(usePlug().who)?.as === 'visitor';
  if (visitor)
    return (
      <div className="lm">
        <Pane label="What can leave">
          {head('What can leave you')}
          <p className="rk-note">{TELLS}</p>
          <button type="button" className="press" onClick={door}>
            Sign in
          </button>
        </Pane>
      </div>
    );
  return (
    <div className="lm">
      <h1>What can leave</h1>
      <Pane label="In one day">
        <Daily engine={engine} head={head} />
      </Pane>
      <Pane label="What can still go">
        <Open engine={engine} head={head} />
        <div className="lm-off">
          <Off engine={engine} head={head} />
        </div>
      </Pane>
    </div>
  );
}
