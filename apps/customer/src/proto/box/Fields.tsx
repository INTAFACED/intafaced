import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, Key, SearchInput } from '@intafaced/ui/app';
import {
  choiceName,
  fieldsOf,
  filledSpec,
  missingText,
  valueOf,
  withValue,
  wrongWith,
  type FieldId,
  type RowField,
  type Values,
} from './fields';
import type { Result } from './search';
import { refuse, reviewFilled } from './ui';

type ChoiceField = Extract<RowField, { kind: 'choice' }>;
type Part = {
  value: string;
  wrong: boolean;
  set: (value: string) => void;
  keys: (e: KeyboardEvent<HTMLElement>, edges: { start: boolean; end: boolean }) => void;
  attach: (el: HTMLElement | null) => void;
};

function Choice({ field, value, wrong, set, keys, attach }: Part & { field: ChoiceField }) {
  const [list, setList] = useState<{ typed: string; at: number } | null>(null);
  const chosen = field.options.findIndex(([v]) => v === value);
  const label = field.options[chosen]?.[1];
  const shown = list ? field.options.filter(([v, name]) => `${name} ${choiceName(v)}`.toLowerCase().includes(list.typed)) : [];
  const at = list ? Math.min(list.at, Math.max(0, shown.length - 1)) : 0;
  const open = (typed = '') => setList({ typed, at: typed ? 0 : Math.max(0, chosen) });
  const take = (v: string | undefined) => {
    if (v !== undefined) set(v);
    setList(null);
  };
  const step = (by: 1 | -1) => {
    const lowest = field.preset === undefined ? -1 : 0;
    const to = Math.max(lowest, Math.min(field.options.length - 1, chosen + by));
    if (to !== chosen) set(to < 0 ? '' : field.options[to]![0]);
  };
  const own = (e: KeyboardEvent<HTMLButtonElement>): boolean => {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const letter = e.key.length === 1 && e.key !== ' ' ? e.key.toLowerCase() : null;
    if (!list) {
      if (e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowUp') step(-1);
      else if (e.key === ' ') open();
      else if (letter && /[\p{L}\p{N}]/u.test(letter)) open(letter);
      else return false;
      return true;
    }
    if (e.key === 'ArrowDown') setList({ ...list, at: Math.min(shown.length - 1, at + 1) });
    else if (e.key === 'ArrowUp') setList({ ...list, at: Math.max(0, at - 1) });
    else if (e.key === 'Enter' || (e.key === ' ' && !list.typed)) {
      if (!e.repeat) take(shown[at]?.[0]);
    } else if (e.key === 'Escape') setList(null);
    else if (e.key === 'Backspace') setList({ typed: list.typed.slice(0, -1), at: 0 });
    else if (letter) setList({ typed: list.typed + letter, at: 0 });
    else return false;
    return true;
  };
  return (
    <span ref={(el) => attach(el?.querySelector('button') ?? null)} className="bx-arg" data-wrong={wrong || undefined}>
      <Key
        variant="quiet"
        tabIndex={-1}
        data-field={field.id}
        role="combobox"
        aria-label={field.hint}
        aria-haspopup="listbox"
        aria-expanded={Boolean(list)}
        aria-controls={list ? 'bx-choices' : undefined}
        aria-activedescendant={list && shown.length ? `bx-c-${at}` : undefined}
        aria-invalid={wrong || undefined}
        onBlur={() => setList(null)}
        onClick={(e) => {
          e.currentTarget.focus();
          if (list) setList(null);
          else open();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (own(e)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          keys(e, { start: true, end: true });
        }}
        onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
      >
        <span className={label ? undefined : 'bx-q'}>{label ?? field.hint}</span>
        <Icon name="chevdown" small />
      </Key>
      {list ? (
        <span className="bx-choices" id="bx-choices" role="listbox" aria-label={field.hint}>
          {shown.map(([v, name], i) => (
            <span key={v} id={`bx-c-${i}`} role="option" aria-selected={i === at} className="bx-row" onClick={() => take(v)}>
              <b>{field.id === 'from' || field.id === 'to' ? choiceName(name) : name}</b>
              {v === value ? <Icon name="check" small /> : null}
            </span>
          ))}
          {shown.length ? null : <span className="bx-q">Nothing for “{list.typed}”.</span>}
        </span>
      ) : null}
    </span>
  );
}

function Amount({ field, value, wrong, set, keys, attach }: Part & { field: Extract<RowField, { kind: 'text' }> }) {
  return (
    <span className="bx-arg" data-wrong={wrong || undefined}>
      <SearchInput
        ref={attach}
        tabIndex={-1}
        data-field={field.id}
        inputMode="decimal"
        autoComplete="off"
        aria-label={field.unit ? `${field.hint} in ${field.unit}` : field.hint}
        aria-invalid={wrong || undefined}
        placeholder={field.hint}
        value={value}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const { selectionStart, value: text } = e.currentTarget;
          keys(e, { start: selectionStart === 0, end: selectionStart === text.length });
        }}
      />
      {field.unit ? <span className="bx-unit">{field.unit}</span> : null}
    </span>
  );
}

type Filled = { row: string | null; values: Values; showWrong: boolean };
const EMPTY: Filled = { row: null, values: {}, showWrong: false };

export type RowFields = {
  count: number;
  ready: boolean;
  first: () => void;
  firstEmpty: () => void;
  last: () => void;
  run: () => void;
  node: ReactNode;
};

export function useRowFields(
  row: Result | undefined,
  open: boolean,
  box: { enter: () => void; backToSearch: () => void; close: () => void; searchIsEmpty: boolean },
): RowFields {
  const [kept, setKept] = useState<Filled>(EMPTY);
  const places = useRef(new Map<FieldId, HTMLElement>());
  const id = open ? (row?.id ?? null) : null;
  const filled = kept.row === id ? kept : { ...EMPTY, row: id };
  if (kept.row !== id) setKept(filled);
  const { values, showWrong } = filled;
  const fields = fieldsOf(row, values);

  const attach = useCallback((name: FieldId, el: HTMLElement | null) => {
    if (el) places.current.set(name, el);
    else places.current.delete(name);
  }, []);

  const goTo = (i: number) => {
    const el = fields[i] && places.current.get(fields[i].id);
    if (!el) return;
    box.enter();
    el.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement) el.select();
  };
  const firstEmpty = () =>
    goTo(
      Math.max(
        0,
        fields.findIndex((f) => !valueOf(f, values)),
      ),
    );

  const run = (from: number) => {
    const i = fields.findIndex((f) => wrongWith(f, fields, values) !== null);
    const spec = filledSpec(row, values);
    if (i < 0) {
      if (row && spec) reviewFilled(row, spec);
      return;
    }
    const field = fields[i]!;
    const why = wrongWith(field, fields, values)!;
    setKept({ ...filled, showWrong: true });
    if (why !== 'missing') refuse(field.hint, why);
    else if (i === from) refuse('Something is missing', missingText(field));
    goTo(i);
  };

  const keysOf =
    (i: number): Part['keys'] =>
    (e, edges) => {
      const mod = e.metaKey || e.ctrlKey;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'Enter') {
        stop();
        if (!mod && !e.altKey && !e.shiftKey && !e.repeat) run(i);
        return;
      }
      if (mod || e.altKey) return;
      const back = () => (i === 0 ? box.backToSearch() : goTo(i - 1));
      if (e.key === 'Tab') {
        stop();
        if (e.shiftKey) back();
        else if (i === fields.length - 1) box.backToSearch();
        else goTo(i + 1);
      } else if (e.key === 'Escape') {
        stop();
        if (box.searchIsEmpty) box.close();
        else box.backToSearch();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') stop();
      else if (e.shiftKey) return;
      else if (e.key === 'ArrowLeft' && edges.start) {
        stop();
        back();
      } else if (e.key === 'ArrowRight' && edges.end) {
        stop();
        if (i < fields.length - 1) goTo(i + 1);
      }
    };

  return {
    count: fields.length,
    ready: fields.length > 0 && filledSpec(row, values) !== null,
    first: () => goTo(0),
    firstEmpty,
    last: () => goTo(fields.length - 1),
    run: () => run(-1),
    node: fields.length ? (
      <div className="bx-args" role="group" aria-label={row?.label}>
        {fields.map((field, i) => {
          const part = {
            value: valueOf(field, values),
            wrong: showWrong && wrongWith(field, fields, values) !== null,
            set: (value: string) => setKept({ ...filled, showWrong: false, values: withValue(row, values, field.id, value) }),
            keys: keysOf(i),
            attach: (el: HTMLElement | null) => attach(field.id, el),
          };
          const key = `${id}:${field.id}`;
          return field.kind === 'choice' ? <Choice key={key} field={field} {...part} /> : <Amount key={key} field={field} {...part} />;
        })}
      </div>
    ) : null,
  };
}
