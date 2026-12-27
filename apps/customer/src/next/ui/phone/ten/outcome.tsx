/**
 * The ten minutes on the phone, while they run and once they are over: one page that holds still. The candles go on in the room that was hidden, the
 * two outcomes run under them, and at the end only the sentence and what lies under the thumb are other ones. What each did stands below.
 */
import type { JSX, ReactNode } from 'react';
import type { Dec } from '../../../plug.ts';
import type { ReplayPosition, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { signedUsd, deltaTone, usd } from '../../replay/format.ts';
import { Pane } from '../pool.tsx';
import { Hour, type Runs } from './hour.tsx';

interface One {
  readonly name: string;
  readonly holds: Dec;
  readonly made: Dec;
  /** What they decided. The other one stands beside it to be held against. */
  readonly yours: boolean;
}
export function TenOutcome(props: {
  hour: ReplayScenarioPublic;
  position: ReplayPosition;
  finished: boolean;
  head: ReactNode;
  runs: Runs;
  lines: ReactNode;
  pair: readonly One[];
  did: ReactNode;
  dollars: ReactNode;
  bar: ReactNode;
}): JSX.Element {
  const { hour, position, finished, head, runs, lines, pair, did, dollars, bar } = props;
  return (
    <>
      <div className="tn-out" data-over={finished || undefined}>
        <Pane className="tn-hold" label={finished ? 'The result' : 'The ten minutes'} r={14}>
          <div className="tn-head">{head}</div>
          <Hour of={hour} position={position} runs={runs} />
        </Pane>
        <Pane className="tn-lines" label="Both outcomes" r={14}>
          <div className="tn-race">{lines}</div>
          <dl>
            {pair.map((one, i) => (
              <div key={i}>
                <dt>
                  {one.name}
                  {one.yours ? <b> · your choice</b> : null}
                </dt>
                <dd>
                  {usd(one.holds)} <small className={deltaTone(one.made)}>{signedUsd(one.made)}</small>
                </dd>
              </div>
            ))}
          </dl>
        </Pane>
      </div>
      <Pane className="tn-did" label="What happened" r={14}>
        {did}
      </Pane>
      {dollars}
      <div className="rp-ph-bar float tn-bar" data-over={finished || undefined}>
        {bar}
      </div>
    </>
  );
}
