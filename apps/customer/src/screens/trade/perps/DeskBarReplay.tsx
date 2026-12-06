/**
 * Bar replay on the desk's chart (J-charts-desk-08 #5: "Starts bar replay 100 bars back at 4x → The chart moves forward one
 * bar at a time; the real data is untouched"), as the Charts room has it, with the room's own replay state (`charts/replay.ts`).
 * The chart is cut at a past bar of the bars it holds and moves forward one bar at a time at the speed picked. Only what is
 * drawn changes: the venue's candles are kept as they were read, and leaving replay draws them all again. A replay belongs
 * to one market, interval and price source; changing any of them ends it. While it runs, the chart's order entry, alerts
 * and price bell are off, because the chart shows past bars, not the market now.
 */
import { useState, type FormEvent } from 'react';
import { Button, Field, Select } from '@intafaced/ui/lit';
import type { Candle } from '../../../data/types';
import { REPLAY_SPEEDS, replayBars, replayStart, useReplay, type Replay, type ReplayRefusal, type ReplaySpeed } from '../../charts/replay';
import { perpsChartCopy } from './chart-copy';
import { RdMark } from './redesign/icons';

type Words = ReturnType<typeof perpsChartCopy.useCopy>['t'];

/** How many bars back the form offers first, the journey's own figure. */
const FIRST_BACK = 100;

/** The words for a replay that cannot start: each reason says its own fact, so a count is never read as a bar back. */
function replayRefusalText(reason: ReplayRefusal, most: number, bars: number, t: Words): string {
  if (reason === 'whole') return t('Replay whole');
  if (reason === 'least') return t('Replay least');
  if (reason === 'few') return t('Replay few', { bars: String(bars) });
  // Too deep needs at least two bars held, so `bars` is always plural; the count is the deepest start.
  return t('Replay too deep', { count: String(most), bars: String(bars) });
}

export type DeskReplay = ReturnType<typeof useDeskReplay>;

/**
 * The chart's replay, held for `key` (the market, interval and price source drawn). A replay started for another key is
 * ended at the next render, so a replay never runs over a chart it was not started on.
 */
export function useDeskReplay(key: string) {
  const controls = useReplay();
  const [startedFor, setStartedFor] = useState<string | null>(null);
  // Counts the replays started, so each one opens the chart afresh on its own cut.
  const [run, setRun] = useState(0);
  if (controls.replay !== null && startedFor !== key) {
    controls.exit();
    setStartedFor(null);
  }
  const active: Replay | null = controls.replay !== null && startedFor === key ? controls.replay : null;
  return {
    controls,
    active,
    run,
    /** The bars to draw: the chart's own, or the replay's frozen copy up to its cut. */
    drawn: (bars: readonly Candle[] | null): readonly Candle[] | null =>
      bars === null || active === null ? bars : replayBars(bars, active),
    start: (bars: readonly Candle[], position: number, speed: ReplaySpeed) => {
      setStartedFor(key);
      setRun((n) => n + 1);
      controls.start(bars, position, speed);
    },
  };
}

export function DeskBarReplay({ bars, replay, onClose }: { bars: readonly Candle[]; replay: DeskReplay; onClose: () => void }) {
  const { t } = perpsChartCopy.useCopy();
  const [note, setNote] = useState<string | null>(null);
  const { active, controls } = replay;

  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const back = Number(form.get('back'));
    const speed = Number(form.get('speed'));
    const at = replayStart(bars.length, back);
    if (!at.ok) return setNote(replayRefusalText(at.reason, at.most, bars.length, t));
    setNote(null);
    replay.start(bars, at.position, (REPLAY_SPEEDS as readonly number[]).includes(speed) ? (speed as ReplaySpeed) : 1);
  };
  const close = () => {
    controls.exit();
    onClose();
  };
  const speeds = REPLAY_SPEEDS.map((x) => ({ value: String(x), label: `${x}x` }));

  return (
    <div
      className="pdc-date pdc-replay"
      role="group"
      aria-label={t('Bar replay')}
      data-testid="perps-chart-replay"
      data-replaying={active ? 'true' : 'false'}
      data-playing={active?.playing ? 'true' : 'false'}
    >
      {active ? (
        <div className="pdc-date-form">
          <span role="status" data-testid="perps-chart-replay-position">
            {t('Replay position', { bar: String(active.position + 1), bars: String(active.bars.length) })}
          </span>
          {active.playing ? (
            <Button tone="quiet" size="sm" type="button" onClick={controls.pause}>
              {t('Replay pause')}
            </Button>
          ) : (
            <Button tone="quiet" size="sm" type="button" onClick={controls.play} disabled={active.position >= active.bars.length - 1}>
              {t('Replay play')}
            </Button>
          )}
          <Button tone="quiet" size="sm" type="button" onClick={controls.step} disabled={active.position >= active.bars.length - 1}>
            {t('Replay step')}
          </Button>
          <Select
            label={t('Replay speed')}
            value={String(active.speed)}
            onChange={(value) => controls.speed(Number(value) as ReplaySpeed)}
            options={speeds}
          />
          <Button tone="quiet" size="sm" type="button" onClick={controls.exit}>
            {t('Exit replay')}
          </Button>
          <Button tone="bare" type="button" aria-label={t('Replay close')} title={t('Replay close')} onClick={close}>
            <RdMark name="remove" size={12} />
          </Button>
        </div>
      ) : (
        <form className="pdc-date-form" aria-label={t('Bar replay')} onSubmit={start}>
          <Field label={t('Bars back')} type="number" name="back" min={1} step={1} defaultValue={FIRST_BACK} required />
          <Select label={t('Replay speed')} name="speed" defaultValue="1" options={speeds} />
          <Button tone="quiet" size="sm" type="submit">
            {t('Start replay')}
          </Button>
          <Button tone="bare" type="button" aria-label={t('Replay close')} title={t('Replay close')} onClick={close}>
            <RdMark name="remove" size={12} />
          </Button>
        </form>
      )}
      <p className="lt-note">{t('Replay note')}</p>
      {note ? (
        <p className="lt-note" role="status" data-testid="perps-chart-replay-note">
          {note}
        </p>
      ) : null}
    </div>
  );
}
