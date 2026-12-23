import { words } from './words';

/** What Room22 holds: its entries in the person's own order, the one that is open, and what the person typed to narrow them. */
export interface Entry {
  readonly id: string;
  readonly name: string;
  readonly group: 'first' | 'second' | 'third';
  readonly pinned: boolean;
  readonly hidden: boolean;
}

export interface State {
  readonly entries: readonly Entry[];
  readonly open: string | null;
  readonly query: string;
  readonly showHidden: boolean;
}

export type Action =
  | { do: 'open'; id: string }
  | { do: 'close' }
  | { do: 'type'; query: string }
  | { do: 'pin'; id: string }
  | { do: 'hide'; id: string }
  | { do: 'show-hidden'; yes: boolean }
  | { do: 'rename'; id: string; name: string }
  | { do: 'move'; id: string; by: 1 | -1 };

export const EMPTY: State = { entries: [], open: null, query: '', showHidden: false };

const change = (state: State, id: string, how: (entry: Entry) => Entry): State => ({
  ...state,
  entries: state.entries.map((entry) => (entry.id === id ? how(entry) : entry)),
});

/** A name is never empty, and never longer than one line can hold. */
export function nameOf(typed: string, before: string): string {
  const name = typed.trim().replace(/\s+/g, ' ').slice(0, 56);
  return name === '' ? before : name;
}

function moved(entries: readonly Entry[], id: string, by: 1 | -1): readonly Entry[] {
  const at = entries.findIndex((entry) => entry.id === id);
  const other = entries[at + by];
  const mine = entries[at];
  if (!mine || !other) return entries;
  const next = [...entries];
  next[at] = other;
  next[at + by] = mine;
  return next;
}

export function reduce(state: State, action: Action): State {
  switch (action.do) {
    case 'open':
      return state.entries.some((entry) => entry.id === action.id) ? { ...state, open: action.id } : state;
    case 'close':
      return { ...state, open: null };
    case 'type':
      return { ...state, query: action.query };
    case 'pin':
      return change(state, action.id, (entry) => ({ ...entry, pinned: !entry.pinned }));
    case 'hide': {
      const next = change(state, action.id, (entry) => ({ ...entry, hidden: !entry.hidden }));
      return next.open === action.id && !next.showHidden ? { ...next, open: null } : next;
    }
    case 'show-hidden':
      return { ...state, showHidden: action.yes };
    case 'rename':
      return change(state, action.id, (entry) => ({ ...entry, name: nameOf(action.name, entry.name) }));
    case 'move':
      return { ...state, entries: moved(state.entries, action.id, action.by) };
  }
}

/** What the list shows: pinned ones first, then the person's own order. */
export function visible(state: State): readonly Entry[] {
  const asked = state.query.trim().toLocaleLowerCase();
  const shown = state.entries.filter(
    (entry) => (state.showHidden || !entry.hidden) && (asked === '' || entry.name.toLocaleLowerCase().includes(asked)),
  );
  return [...shown.filter((entry) => entry.pinned), ...shown.filter((entry) => !entry.pinned)];
}

export const emptyWords = (state: State): string => (state.query.trim() === '' ? words.none : words.noMatch);
