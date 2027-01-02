/** Where somebody writes a line of their own: its formula, its name, and while they type what is wrong with it or where it will stand. */
import { useState } from 'react';
import { Icon, useStored } from '../core';
import {
  called,
  type ChartSet,
  isOn,
  MOST,
  nameOf,
  NAME_LENGTH,
  ownIn,
  pressed,
  saved,
  savedOwn,
  setsOf,
  withOwn,
  without,
} from './chart-sets';
import { type Own, ownLine, type Used } from './own-studies';
import './chart-sets.css';

const NONE: readonly unknown[] = [];
/** The form that belongs to what is typed in the field above it, so that Enter there adds it. */
export const TYPED = 'own-line-typed';
/** More than a word: whoever types it writes a formula. */
export const isFormula = (text: string): boolean => /[-+*/<>?[(]/.test(text);
/** What they saved, and by which word in its name or its formula. */
export function useOwnLines(word: string): readonly ChartSet[] {
  const [raw] = useStored<readonly unknown[]>('chart-sets', NONE);
  return setsOf(raw).filter((one) => {
    const own = ownIn(one);
    return !!own && `${own.name} ${own.text}`.toLowerCase().includes(word);
  });
}
export interface OwnLinesProps {
  lines: readonly ChartSet[];
  studies: readonly Used[];
  put(studies: readonly Used[]): void;
  /** What was typed to find one. Empty: everything shows, with the way to a new one. */
  find: string;
  /** The one that Enter takes. */
  lit: string | null;
}
/** In the list of indicators: the lines they wrote, each one press away from this chart, and a new one. */
export function OwnLines({ lines, studies, put, find, lit }: OwnLinesProps) {
  const [raw, keep] = useStored<readonly unknown[]>('chart-sets', NONE),
    [writes, write] = useState(false),
    [gone, went] = useState<ChartSet | null>(null),
    done = (own: Own): void => {
      write(false);
      put(withOwn(studies, own));
    };
  return (
    <div role="group" aria-label="Your own">
      <h4>Your own</h4>
      {lines.map((one) => {
        const on = isOn(one, studies);
        return (
          <div className="line" key={one.id}>
            <button
              type="button"
              id={'hit-' + one.id}
              className={(on ? 'on' : '') + (lit === one.id ? ' lit' : '')}
              aria-pressed={on}
              title={ownIn(one)!.text}
              onClick={() => put(pressed(one, studies))}
            >
              <span className="setName">{one.name}</span>
              <small>{on ? <Icon name="check" size={12} /> : ''}</small>
            </button>
            <button
              type="button"
              className="tool"
              aria-label={`Delete ${one.name}`}
              title={`Delete ${one.name}`}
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
      {gone && !called(setsOf(raw), gone.name) && (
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
      {find ? (
        isFormula(find) && !lines.length && <OwnForm was={null} text={find} done={done} />
      ) : writes ? (
        <OwnForm was={null} done={done} />
      ) : (
        <button type="button" onClick={() => write(true)}>
          Write a formula
        </button>
      )}
    </div>
  );
}
export interface OwnFormProps {
  /** What stands there now. Null: a new one. */
  was: Own | null;
  /** Typed somewhere else already. */
  text?: string;
  done(own: Own): void;
}
export function OwnForm({ was, text: typed, done }: OwnFormProps) {
  const [raw, keep] = useStored<readonly unknown[]>('chart-sets', NONE),
    [text, type] = useState(was?.text ?? ''),
    [name, call] = useState(was?.name ?? ''),
    formula = (typed ?? text).trim(),
    line = ownLine(formula),
    wrong = 'wrong' in line ? line.wrong : null,
    sets = setsOf(raw),
    own: Own = { name: nameOf(name) || nameOf(formula), text: formula },
    there = called(sets, own.name),
    stops =
      there && !ownIn(there)
        ? `“${there.name}” is a set of indicators. Give this another name.`
        : !there && sets.length >= MOST
          ? `You have ${MOST} sets. Remove one first.`
          : null;
  return (
    <form
      id={typed === undefined ? undefined : TYPED}
      className="ownFormula"
      onSubmit={(e) => {
        e.preventDefault();
        if (wrong || stops) return;
        keep(savedOwn(raw, own));
        done(own);
        type('');
        call('');
      }}
    >
      {typed === undefined && (
        <div className="field">
          <input
            aria-label="Formula"
            placeholder="ema(close, 20) - ema(close, 50)"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={!!formula && !!wrong}
            value={text}
            onChange={(e) => type(e.target.value)}
          />
        </div>
      )}
      <div className="setSave">
        <div className="field">
          <input
            aria-label="Name of the indicator"
            placeholder="Name"
            maxLength={NAME_LENGTH}
            autoComplete="off"
            value={name}
            onChange={(e) => call(e.target.value)}
          />
        </div>
        <button type="submit" disabled={!!(wrong ?? stops)}>
          {was ? 'Save' : there ? 'Replace' : 'Add'}
        </button>
      </div>
      {formula && (
        <p className="pad muted" role="status">
          {wrong ?? stops ?? ('on' in line && line.on === 'price' ? 'On the price' : 'Below the chart')}
        </p>
      )}
    </form>
  );
}
