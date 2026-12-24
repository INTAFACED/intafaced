/**
 * Where the colour is chosen, while the page behind it changes. One row: the tones, how strong the colour is, how dark it lies, a way between
 * green and blue of one's own, how sharp the corners are, and whether coins keep the colours of their makers. While it is open, [ and ] walk
 * through the tones.
 */
import { useEffect, useSyncExternalStore, type CSSProperties, type JSX } from 'react';
import { TONES, look, useLook, type Look } from './tone.ts';
import { useKept } from '../columns/kept.ts';
import './tuner.css';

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

/** Typing "colours" opens it: `turn(true)`. Nothing on the screen does, and it is closed again the next time the page opens. */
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

export function Tuner({ shut }: { shut(): void }): JSX.Element {
  const l = useLook(),
    samples = useKept([l.strong, l.light], () => TONES.map((t) => ({ t, bg: sample(look.of(t.id)) }))),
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
