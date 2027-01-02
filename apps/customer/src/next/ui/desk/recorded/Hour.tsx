/**
 * The desk of the recorded hour, on a plug of its own, and every part that only this desk shows. All of it comes in one file once somebody asks for that
 * hour (`Times.tsx`): the desk of now needs nothing of it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { handOver } from '../../../base/handed';
import { backToNow, doneRecorded, runRecorded } from '../../../base/recorded';
import { roomOf } from '../../../base/size';
import type { ProductProps } from '../../../base/house';
import type { Dec, Plug } from '../../../plug';
import type { ReplayDecision, ReplayScenarioPublic } from '../../../plug/replay';
import { createReplayPlug } from '../../replay/replay-plug';
import { kinds } from '../boxes/Boxes';
import { RecordedBar } from './Bar';
import { recordedDesks } from './boxes';
import { Decide } from './Decide';
import { RecordedContext, type RecordedDesk } from './now';
import { Rungs } from './Rungs';
import './recorded.css';

export { drawn, sweep } from './sweep';

type Leave = ProductProps['leave'];

export function Hour({
  plug,
  scenario,
  leave,
  children,
}: {
  plug: Plug;
  scenario: ReplayScenarioPublic;
  leave: Leave;
  children: (plug: Plug, market: string) => ReactNode;
}) {
  const [running, run] = useState(false),
    [stop, askStop] = useState<Dec | null>(null),
    sending = useRef(false),
    here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const decide = useCallback(
    async (decision: ReplayDecision): ReturnType<RecordedDesk['decide']> => {
      if (sending.current) return { ok: false, words: 'The ten minutes are running already.' };
      sending.current = true;
      run(true);
      const it = await runRecorded(plug.replay!, scenario, decision);
      sending.current = false;
      run(false);
      if (!it.ok) return it;
      // They went back meanwhile: nothing opens over what they look at now.
      if (!here.current) return { ok: true };
      handOver({ scenario, decision, result: it.value });
      doneRecorded();
      leave?.({ room: 'replay' });
      return { ok: true };
    },
    [plug, scenario, leave],
  );
  const own = useMemo(() => {
    const room = roomOf(window),
      other = scenario.markets.find((m) => m.symbol !== scenario.primaryMarket)?.symbol ?? null;
    return createReplayPlug({
      scenario,
      onDecision: decide,
      boxes: recordedDesks(
        Math.max(300, Math.round(room.w - 8)),
        Math.max(200, Math.round(room.h - 62)),
        kinds,
        scenario.primaryMarket,
        other,
      ),
    });
  }, [scenario, decide]);
  const now = useMemo<RecordedDesk>(
    () => ({ scenario, decide, running, stop, askStop, back: backToNow, Bar: RecordedBar, Decide, Rungs }),
    [scenario, decide, running, stop],
  );
  return <RecordedContext.Provider value={now}>{children(own, scenario.primaryMarket)}</RecordedContext.Provider>;
}
