/** Above the indicators: the sets somebody saved, each one press away, and a name for what stands on this chart now. */
import { useContext, useState, useSyncExternalStore } from 'react';
import { BenchContext, type useBench } from '../boxes/Boxes';
import { Icon, useStored } from '../core';
import { alike, called, MOST, nameOf, NAME_LENGTH, onto, ownIn, saved, setsOf, without, words, type ChartSet } from './chart-sets';
import type { Used } from './studies';
import './chart-sets.css';

const NONE: readonly unknown[] = [];
/** The same set on every chart of this desk, as one step to undo. It stands there only where the desk has more than one. */
function OnAll({ one, bench: { store } }: { one: ChartSet; bench: ReturnType<typeof useBench> }) {
  const { desk } = useSyncExternalStore(store.watch, store.read),
    charts = Object.entries(desk.boxes).filter(([, box]) => box.kind === 'chart');
  if (charts.length < 2) return null;
  const words = `Put ${one.name} on all ${charts.length} charts`;
  return (
    <button
      type="button"
      className="tool"
      aria-label={words}
      title={words}
      onClick={() =>
        store.edit(
          `${one.name} on ${charts.length} charts`,
          (now) => ({
            ...now,
            boxes: {
              ...now.boxes,
              ...Object.fromEntries(charts.map(([id, box]) => [id, { ...box, chosen: { ...(box.chosen as object), studies: onto(one) } }])),
            },
          }),
          { say: true },
        )
      }
    >
      All
    </button>
  );
}
export interface SetsProps {
  studies: readonly Used[];
  put(studies: readonly Used[]): void;
}
export function Sets({ studies, put }: SetsProps) {
  const bench = useContext(BenchContext) as ReturnType<typeof useBench> | null,
    [raw, keep] = useStored<readonly unknown[]>('chart-sets', NONE),
    [name, call] = useState(''),
    [gone, went] = useState<ChartSet | null>(null),
    sets = setsOf(raw),
    there = called(sets, name),
    stands = !!there && alike(there.studies, studies),
    shown = sets.filter((one) => !ownIn(one)),
    full = !there && sets.length >= MOST;
  return (
    <>
      {shown.length > 0 && (
        <div role="group" aria-label="Your sets">
          <h4>Your sets</h4>
          {shown.map((one) => {
            const on = alike(one.studies, studies);
            return (
              <div className="line" key={one.id}>
                <button type="button" className={on ? 'on' : ''} aria-pressed={on} title={words(one)} onClick={() => put(onto(one))}>
                  <span className="setName">{one.name}</span>
                  <small>{on ? <Icon name="check" size={12} /> : one.studies.length}</small>
                </button>
                {bench && <OnAll one={one} bench={bench} />}
                <button
                  type="button"
                  className="tool"
                  aria-label={`Remove set ${one.name}`}
                  title={`Remove set ${one.name}`}
                  onClick={() => {
                    went(one);
                    keep(without(raw, one.id));
                  }}
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {gone && !called(sets, gone.name) && (
        <button
          type="button"
          onClick={() => {
            keep(saved(raw, gone.name, gone.studies));
            went(null);
          }}
        >
          Bring back {gone.name}
        </button>
      )}
      {studies.length > 0 && (
        <form
          className="setSave"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nameOf(name) || stands || full) return;
            keep(saved(raw, name, studies));
            call('');
          }}
        >
          <div className="field">
            <input
              aria-label="Name for the indicators on this chart"
              placeholder="Save these as a set"
              maxLength={NAME_LENGTH}
              autoComplete="off"
              value={name}
              onChange={(e) => call(e.target.value)}
            />
          </div>
          <button type="submit" disabled={!nameOf(name) || stands || full}>
            {stands ? 'Saved' : there ? 'Replace' : 'Save'}
          </button>
        </form>
      )}
      {full && nameOf(name) && <p className="pad muted">You have {MOST} sets. Remove one first.</p>}
    </>
  );
}
