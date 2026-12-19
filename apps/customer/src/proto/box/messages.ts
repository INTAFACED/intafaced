import type { Word } from './store';

export type MessageAction = { do: 'keep-word'; word: Word } | { do: 'read-prices' };
export type Toast = {
  id: number;
  title: string;
  sub?: string;
  tone: 'ok' | 'error' | 'work';
  sticky?: boolean;
  done?: boolean;
  actions?: readonly MessageAction[];
};
export type Note = { id: number; at: number };
type Told = { toasts: Toast[]; note: Note | null; open: boolean };

export const IN_BAR_MS = 3_000;
export const ON_SCREEN_MS = 1_200;
export const ON_SCREEN_LONG_MS = 3_000;
export const MONEY_DONE_MS = 6_000;

export const ACTION_KEYS: Record<MessageAction['do'], string> = { 'keep-word': 'u', 'read-prices': 'r' };
export const actionName = (a: MessageAction) => (a.do === 'keep-word' ? `Use “${a.word.word}”` : 'Try again');

export function standsFor(t: Toast, open: boolean): number | null {
  if (t.sticky || t.tone === 'work') return null;
  if (t.done) return MONEY_DONE_MS;
  if (open) return IN_BAR_MS;
  return t.tone === 'error' || t.actions?.length ? ON_SCREEN_LONG_MS : ON_SCREEN_MS;
}

type Hold = 'pointer' | 'note' | 'menu';
type Clock = { since: number; holds: Set<Hold>; timer?: ReturnType<typeof setTimeout> };

export function createMessages(get: () => Told, set: (next: Partial<Told>) => void) {
  const clocks = new Map<number, Clock>();
  let last = 0;
  let cameFrom: HTMLElement | null = null;

  const stop = (clock: Clock) => {
    clearTimeout(clock.timer);
    clock.timer = undefined;
  };
  const run = (id: number) => {
    const clock = clocks.get(id);
    const t = get().toasts.find((x) => x.id === id);
    if (!clock || !t) return;
    stop(clock);
    const ms = standsFor(t, get().open);
    if (ms !== null && clock.holds.size === 0) clock.timer = setTimeout(() => drop(id), ms);
  };
  const hold = (id: number, why: Hold) => {
    const clock = clocks.get(id);
    if (!clock) return;
    clock.holds.add(why);
    stop(clock);
  };
  const letGo = (id: number, why: Hold) => {
    if (clocks.get(id)?.holds.delete(why)) run(id);
  };

  const closeNote = (restore = true) => {
    const { note } = get();
    if (!note) return;
    const to = cameFrom?.isConnected ? cameFrom : null;
    cameFrom = null;
    set({ note: null });
    letGo(note.id, 'note');
    if (!restore) return;
    (to ?? (get().open ? document.querySelector<HTMLElement>('.bx-box [data-main]') : null))?.focus({ preventScroll: true });
  };
  const openNote = (id: number) => {
    if (!get().toasts.some((t) => t.id === id)) return;
    cameFrom = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    hold(id, 'note');
    set({ note: { id, at: 0 } });
  };

  const put = (toasts: Toast[]) => {
    const { note } = get();
    if (note && !toasts.some((t) => t.id === note.id)) closeNote();
    set({ toasts });
    for (const [id, clock] of clocks)
      if (!toasts.some((t) => t.id === id)) {
        stop(clock);
        clocks.delete(id);
      }
  };
  const drop = (id: number) => put(get().toasts.filter((t) => t.id !== id));

  const tell = (message: Omit<Toast, 'id'>, keep: (t: Toast) => boolean): number => {
    const id = (last += 1);
    put([...get().toasts.filter(keep), { id, ...message }]);
    clocks.set(id, { since: performance.now(), holds: new Set() });
    run(id);
    return id;
  };
  const change = (id: number, next: Partial<Toast>) => {
    if (!get().toasts.some((t) => t.id === id)) return false;
    set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, ...next } : t)) });
    run(id);
    return true;
  };

  const moved = () => {
    const { open, toasts } = get();
    closeNote(false);
    const now = performance.now();
    const stays = (t: Toast) => open || standsFor(t, open) === null || t.done || now - (clocks.get(t.id)?.since ?? 0) < ON_SCREEN_MS;
    if (!toasts.every(stays)) put(toasts.filter(stays));
    for (const t of get().toasts) {
      clocks.get(t.id)?.holds.clear();
      run(t.id);
    }
  };
  const menuMoved = (open: boolean) => {
    if (open) closeNote(false);
    for (const t of get().toasts) {
      if (!t.actions?.length) continue;
      if (open) hold(t.id, 'menu');
      else letGo(t.id, 'menu');
    }
  };

  return { tell, change, drop, hold, letGo, openNote, closeNote, moved, menuMoved };
}
