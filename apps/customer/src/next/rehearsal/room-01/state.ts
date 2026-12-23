import { words } from './words';

/** What Room01 holds: its entries in the person's own order, the one that is open, and what the person typed to narrow them. */
export interface Entry {
  readonly id: string;
  readonly name: string;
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

/** The longest name; the box takes no more, so nothing is cut off unseen. */
export const LONGEST = 48;

/** A name is never empty. */
export function nameOf(typed: string, before: string): string {
  const name = typed.trim().replace(/\s+/g, ' ').slice(0, LONGEST);
  return name === '' ? before : name;
}

/** Changes places with the entry shown just above or below it, as long as both are pinned or neither is. */
function moved(state: State, id: string, by: 1 | -1): State {
  const shown = visible(state);
  const at = shown.findIndex((entry) => entry.id === id);
  const mine = shown[at];
  const other = shown[at + by];
  if (!mine || !other || mine.pinned !== other.pinned) return state;
  const swap = (entry: Entry) => (entry.id === mine.id ? other : entry.id === other.id ? mine : entry);
  return { ...state, entries: state.entries.map(swap) };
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
    case 'show-hidden': {
      const gone = !action.yes && state.entries.some((entry) => entry.id === state.open && entry.hidden);
      return { ...state, showHidden: action.yes, open: gone ? null : state.open };
    }
    case 'rename':
      return change(state, action.id, (entry) => ({ ...entry, name: nameOf(action.name, entry.name) }));
    case 'move':
      return moved(state, action.id, action.by);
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

export function emptyWords(state: State): string {
  if (state.entries.length === 0) return words.none;
  return state.query.trim() === '' ? words.allHidden : words.noMatch;
}
