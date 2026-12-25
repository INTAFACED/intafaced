/** Open state for the colour tuner, kept separate from its UI and stylesheet so Home never loads them until opened. */
import { useEffect, useSyncExternalStore } from 'react';
import { TONES, look } from './tone.ts';

const step = (by: number): void => {
  const l = look.read(),
    i = TONES.findIndex((t) => t.id === l.tone);
  look.set({ tone: TONES[(i + by + TONES.length) % TONES.length]!.id, h: null });
};

/** Typing "colours" opens it, and its line in the account: `turn(true)`. It is closed again the next time the page opens. */
export function useTuner(): [boolean, (on: boolean) => void] {
  open_ ??= new URLSearchParams(location.search).get('colours') === '1';
  const on = useSyncExternalStore(watch, () => open_!);
  // While it is open every letter still belongs to the line at the top, so these two keys are taken before it hears them.
  useEffect(() => {
    if (!on) return;
    const f = (e: KeyboardEvent): void => {
      if (
        (e.key !== '[' && e.key !== ']') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as Element | null)?.closest?.('input:not([type=range]),textarea')
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      step(e.key === ']' ? 1 : -1);
    };
    addEventListener('keydown', f, true);
    return () => removeEventListener('keydown', f, true);
  }, [on]);
  return [on, turn];
}

let open_: boolean | null = null;
const heard = new Set<() => void>(),
  watch = (f: () => void): (() => void) => {
    heard.add(f);
    return () => {
      heard.delete(f);
    };
  };

export function turn(v: boolean): void {
  open_ = v;
  for (const f of heard) f();
}
