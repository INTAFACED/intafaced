/**
 * Where the colour is chosen, while the page behind it changes. One row: the tones, how strong the colour is, how dark it lies, a way between
 * green and blue of one's own, how sharp the corners are, and whether coins keep the colours of their makers. [ and ] walk through the tones.
 */
import { useEffect, useMemo, useSyncExternalStore, type CSSProperties, type JSX } from 'react';
import { TONES, look, useLook, type Look } from './tone.ts';
import './tuner.css';

const OPEN = 'glass:look:open-2';
const css = (c: readonly number[], a = 1): string =>
  `rgba(${c
    .slice(0, 3)
    .map((v) => Math.round(Math.min(1, v) ** (1 / 1.6) * 255))
    .join()},${a})`;
/** A small piece of the liquid in that tone. */
function sample(l: Look): string {
  const s = l.streams,
    at = (i: number): readonly number[] => s[Math.min(i, s.length - 1)]!,
    b = l.css['--g0'],
    a = 0.34 + 0.5 * Math.min(1, l.of.light * l.light);
  return `radial-gradient(70% 46% at 24% 30%,${css(at(0), a)},transparent),radial-gradient(60% 34% at 82% 62%,${css(at(1), a * 0.85)},transparent),radial-gradient(80% 30% at 40% 104%,${css(at(2), a * 0.8)},transparent),rgb(${b})`;
}
const step = (by: number): void => {
  const l = look.read(),
    i = TONES.findIndex((t) => t.id === l.tone);
  look.set({ tone: TONES[(i + by + TONES.length) % TONES.length]!.id, h: null });
};

export function useTuner(first: boolean): [boolean, (on: boolean) => void] {
  open_ ??= ((): boolean => {
    const q = new URLSearchParams(location.search).get('colours');
    if (q) return q === '1';
    try {
      return (localStorage.getItem(OPEN) ?? (first ? '1' : '0')) === '1';
    } catch {
      return first;
    }
  })();
  const on = useSyncExternalStore(watch, () => open_!);
  // Every letter belongs to the line at the top, so these two keys are taken before it hears them.
  useEffect(() => {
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
  }, []);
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
function turn(v: boolean): void {
  open_ = v;
  for (const f of heard) f();
  try {
    localStorage.setItem(OPEN, v ? '1' : '0');
  } catch {
    /* private window */
  }
}
/** The press that opens it. */
export const Drop = ({ on, set, words = true }: { on: boolean; set(v: boolean): void; words?: boolean }): JSX.Element => (
  <button type="button" className={`tone-press${on ? ' on' : ''}`} aria-pressed={on} aria-label="Colours" onClick={() => set(!on)}>
    <svg viewBox="0 0 16 16" aria-hidden>
      <path d="M8 2.200c2.300 2.600 3.900 4.700 3.900 6.900a3.900 3.900 0 0 1-7.800 0c0-2.200 1.600-4.300 3.900-6.900z" />
    </svg>
    {words ? 'Colours' : null}
  </button>
);

export function Tuner({ shut }: { shut(): void }): JSX.Element {
  const l = useLook(),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the samples follow how strong and how light it is, which `look.of` reads for itself
    samples = useMemo(() => TONES.map((t) => ({ t, bg: sample(look.of(t.id)) })), [l.strong, l.light]),
    own = l.h !== null,
    h = l.h ?? Math.max(look.LOW, Math.min(look.HIGH, l.of.h));
  const same = l.strong === 1 && l.light === 1 && l.k === 1 && l.coins === 'quiet' && !own;
  return (
    <aside className="tuner" aria-label="Colours and corners">
      <div className="tn-tones" role="listbox" aria-label="Tones">
        {samples.map(({ t, bg }) => (
          <button
            key={t.id}
            type="button"
            role="option"
            aria-selected={!own && t.id === l.tone}
            onClick={(e) => {
              look.set({ tone: t.id, h: null });
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
            }}
          >
            <i style={{ background: bg }} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      <div className="tn-more">
        <Slide name="How much colour" lo={0.2} hi={1.7} at={l.strong} set={(v) => look.set({ strong: v })} step={0.05} />
        <Slide name="Dark to light" lo={0.3} hi={1.8} at={l.light} set={(v) => look.set({ light: v })} step={0.05} />
        <Slide name="Green to blue" lo={look.LOW} hi={look.HIGH} at={h} set={(v) => look.set({ h: v })} step={1} className="way-of" />
        <Slide name="Corners" lo={0} hi={2.4} at={l.k} set={(v) => look.set({ k: v })} step={0.1} />
        <button
          type="button"
          className="tn-coins"
          aria-pressed={l.coins === 'own'}
          onClick={() => look.set({ coins: l.coins === 'own' ? 'quiet' : 'own' })}
        >
          <i />
          Coins in their own colours
        </button>
        <button
          type="button"
          className="tn-back"
          disabled={same}
          onClick={() => look.set({ h: null, strong: 1, light: 1, k: 1, coins: 'quiet' })}
        >
          Reset
        </button>
        <button type="button" className="tn-shut" aria-label="Close" onClick={shut}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    </aside>
  );
}
function Slide({
  name,
  lo,
  hi,
  at,
  set,
  step: by,
  className = '',
}: {
  name: string;
  lo: number;
  hi: number;
  at: number;
  set(v: number): void;
  step: number;
  className?: string;
}): JSX.Element {
  return (
    <label className={`tn-slide ${className}`} style={{ '--p': `${((at - lo) / (hi - lo)) * 100}%` } as CSSProperties}>
      <span>{name}</span>
      <input
        type="range"
        min={lo}
        max={hi}
        step={by}
        value={at}
        onChange={(e) => set(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </label>
  );
}
