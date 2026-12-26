import { memo, useEffect, useState } from 'react';
import { stopNoun, withA } from '../../base/stop-words.ts';
import type { NightEvent, NightRow, Nights, OneNight } from '../../night/answer';
import { HOUR, parse, shortName } from '../../night/sums';
import { Icon } from './art';
import { Sheet } from './dialog';
import { cash, dayOf, hh, hourOf, longDayOf, price, tone } from './say';

const priority = ['forced', 'stop', 'target'] as const;
const hit = (n: OneNight) => priority.find((what) => n.events.some((e) => e.what === what));

interface Props {
  nights: Nights | null;
  rows: readonly NightRow[];
  day: number | null;
  pick(day: number | null): void;
  later: boolean;
  waiting: string | null;
}
export const Picture = memo(function Picture({ nights: n, rows, day, pick, later, waiting }: Props) {
  const hasShort = rows.some((r) => r.side === 'short');
  const guard = hasShort ? stopNoun('short') : stopNoun('long');
  const sideOf = (market: string) => rows.find((r) => r.market === market)?.side;
  const words = (e: NightEvent) => {
    const what = e.what === 'stop' ? `${stopNoun(sideOf(e.market))} at` : e.what === 'target' ? 'target at' : 'forced close at';
    return `${shortName(e.market)} ${what} ${price(e.price)}`;
  };
  const [detail, show] = useState<'date' | 'how' | null>(null);
  const all = n?.nights;
  const count = all?.length ?? 0;
  const chosen = all?.find((d) => d.day === day) ?? all?.find((d) => d.events.length > 0) ?? all?.[0];
  const index = chosen && all ? all.indexOf(chosen) : 0;
  useEffect(() => {
    if (!all?.length || waiting) return;
    const press = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target instanceof Element && e.target.closest('dialog,input,textarea,select,[contenteditable]'))
      )
        return;
      if (e.key === 'Escape') pick(null);
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      pick(all[(index + (e.key === 'ArrowLeft' ? 1 : -1) + count) % count]!.day);
      document.getElementById('sample')?.scrollIntoView({ block: 'nearest' });
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [all, index, count, pick, waiting]);
  if (waiting || !n || !chosen || !all)
    return (
      <section className="waiting" role="status">
        {waiting ?? (n && !n.reading.length ? 'No complete stretch of past prices is available.' : 'Reading the last 30 nights of prices…')}
        {!waiting && !!n?.reading.length && ` ${n.read.have} of ${n.read.of} markets so far. The exchange lets me read a few at a time.`}
      </section>
    );
  const step = (by: number) => pick(all[(index + by + count) % count]!.day);
  const low = all.reduce((a, b) => (parse(a.low.value) < parse(b.low.value) ? a : b));
  const end = hh(chosen.day + n.hours * HOUR);
  const value = cash(chosen.end, true);
  const first = chosen.events.find((e) => e.what === hit(chosen));
  const summary = first ? words(first) + (chosen.events.length > 1 ? ` +${chosen.events.length - 1}` : '') : 'No events';
  const { noun } = n;
  return (
    <section className="replay" aria-label="Past prices">
      <button type="button" className="method" aria-haspopup="dialog" aria-label="How the replay works" onClick={() => show('how')}>
        <b>
          {count} {noun}
          {count === 1 ? '' : 's'}
        </b>{' '}
        Replay only <Icon of="info" size={14} />
      </button>
      <div id="events">
        <span>
          <b>{n.stopped}</b> with {withA(guard)} hit
        </span>
        <span className={n.forced ? 'dn' : ''}>
          <b>{n.forced}</b> with a forced close
        </span>
        {n.without.length > 0 && (
          <button type="button" className="amber" onClick={() => show('how')}>
            {n.without.length} not in it
          </button>
        )}
      </div>
      <div id="calendar">
        {[...all].reverse().map((d) => (
          <i key={d.day} className={`${hit(d) ?? ''} ${d === chosen ? 'selected' : ''}`} />
        ))}
        <input
          aria-label={`Replay by ${noun}`}
          aria-valuetext={`${longDayOf(chosen.day)} ${summary}, ${end} ${value}`}
          type="range"
          min={1}
          max={count}
          value={count - index}
          onChange={(e) => pick(all[count - e.currentTarget.valueAsNumber]!.day)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') pick(null);
          }}
        />
      </div>
      <button className="deepest" type="button" onClick={() => pick(low.day)}>
        Deepest <b>{cash(low.low.value, true)}</b>
      </button>
      <div className="track">
        <button type="button" aria-label={`Previous ${noun}`} disabled={count === 1} onClick={() => step(1)}>
          <Icon of="left" />
        </button>
        <button id="sample" type="button" aria-haspopup="dialog" onClick={() => show('date')}>
          <b>{dayOf(chosen.day)}</b>
          <span>{summary}</span>
          <span>
            {end} <strong className={tone(chosen.end)}>{value}</strong>
          </span>
        </button>
        <button type="button" aria-label={`Next ${noun}`} disabled={count === 1} onClick={() => step(-1)}>
          <Icon of="right" />
        </button>
      </div>
      <span className="sr" role="status">
        {longDayOf(chosen.day)} {summary} {end} {value}
      </span>
      {detail === 'date' && (
        <Sheet title={longDayOf(chosen.day)} close={() => show(null)}>
          <div className="between">
            <button type="button" disabled={count === 1} onClick={() => step(1)}>
              <Icon of="left" /> Previous {noun}
            </button>
            <button type="button" disabled={count === 1} onClick={() => step(-1)}>
              Next {noun}
              <Icon of="right" />
            </button>
          </div>
          {chosen.events.map((e, i) => (
            <p key={i}>
              {hourOf(chosen.day + e.hour * HOUR)} · {words(e)}
            </p>
          ))}
          {!chosen.events.length && <p>No {guard}s, targets or forced closes.</p>}
          <p>
            Deepest · {hourOf(chosen.day + chosen.low.hour * HOUR)} · {cash(chosen.low.value, true)}
          </p>
          <p className="notice">
            At {end} · {value}
          </p>
        </Sheet>
      )}
      {detail === 'how' && (
        <Sheet title="How the replay works" close={() => show(null)}>
          {n.words.map((s) => (
            <p key={s}>
              <b>{s}</b>
            </p>
          ))}
          <p>
            Today’s positions replayed over {count} complete {noun}
            {count === 1 ? '' : 's'}, from {hh(n.from)} to {hh(n.from + n.hours * HOUR)} on your clock.{' '}
            {later && 'For a long absence, the replay uses the last eight hours.'}
          </p>
          <p>
            The replay includes {guard}s, profit targets, funding at today’s rate and forced closes. Hits count {noun}s with {withA(guard)},
            target or forced close.
          </p>
          <p>
            Each bar shows one {noun}. A forced close takes priority over {withA(guard)} hit, then a target. Select the date for every
            event.
          </p>
          <p>The deepest point combines the worst prices of an hour. They may have come at different times.</p>
          {n.without.length > 0 && (
            <p>
              These positions stay at today’s prices, because the exchange has no past prices for them.{' '}
              {n.without.map(shortName).join(', ')}.
            </p>
          )}
          <p className="notice">
            Past prices can’t predict tonight. Real fills can be worse. Use the arrows or tap the strip, then open the date for details.
          </p>
        </Sheet>
      )}
    </section>
  );
});
