/** Above the indicators: the sets somebody saved, each one press away, and a name for what stands on this chart now. */
import { useState } from 'react';
import { Icon, useStored } from '../core';
import { alike, called, MOST, nameOf, NAME_LENGTH, onto, saved, setsOf, without, words, type ChartSet } from './chart-sets';
import type { Used } from './studies';
import './chart-sets.css';

const NONE: readonly unknown[] = [];
export interface SetsProps {
  studies: readonly Used[];
  put(studies: readonly Used[]): void;
}
export function Sets({ studies, put }: SetsProps) {
  const [raw, keep] = useStored<readonly unknown[]>('chart-sets', NONE),
    [name, call] = useState(''),
    [gone, went] = useState<ChartSet | null>(null),
    sets = setsOf(raw),
    there = called(sets, name),
    stands = !!there && alike(there.studies, studies),
    full = !there && sets.length >= MOST;
  return (
    <>
      {sets.length > 0 && (
        <div role="group" aria-label="Your sets">
          <h4>Your sets</h4>
          {sets.map((one) => {
            const on = alike(one.studies, studies);
            return (
              <div className="line" key={one.id}>
                <button type="button" className={on ? 'on' : ''} aria-pressed={on} title={words(one)} onClick={() => put(onto(one))}>
                  <span className="setName">{one.name}</span>
                  <small>{on ? <Icon name="check" size={12} /> : one.studies.length}</small>
                </button>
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
