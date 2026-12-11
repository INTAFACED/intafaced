// @vitest-environment happy-dom
import fc from 'fast-check';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { usePolled } from './use-polled';

type Level = { level: number };
type Reply = ReturnType<typeof usePolled<Level>>;
/** A render with nothing new, or a reload whose read answers this level (a fresh object each time, as a parsed reply is). */
type Step = { kind: 'render' } | { kind: 'reload'; level: number };

const level = fc.integer({ min: 0, max: 2 });
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.constant<Step>({ kind: 'render' }),
  level.map((n): Step => ({ kind: 'reload', level: n })),
);

/** Mounts a caller of usePolled whose read answers the current level, then plays the steps, checking each reply. */
async function play(first: number, steps: Step[]): Promise<void> {
  let current = first;
  const load = () => Promise.resolve<ApiResult<Level>>({ ok: true, data: { level: current } });
  const seen: Reply[] = [];
  function Caller({ tick }: { tick: number }) {
    seen.push(usePolled(load, 'k', 60_000));
    return createElement('span', { 'data-tick': tick });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let tick = 0;
  try {
    await act(async () => root.render(createElement(Caller, { tick: ++tick })));
    const start = seen.at(-1)!;
    expect(start.data).toEqual({ level: first });
    let before = start;
    for (const s of steps) {
      if (s.kind === 'render') act(() => root.render(createElement(Caller, { tick: ++tick })));
      else {
        current = s.level;
        await act(async () => before.reload());
      }
      const after = seen.at(-1)!;
      expect(after.reload).toBe(start.reload);
      expect(after.data).toEqual({ level: current });
      if (after.data?.level === before.data?.level) expect(after).toBe(before);
      else expect(after).not.toBe(before);
      before = after;
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
}

describe('usePolled, as a property', () => {
  // Catches: a poll hook that builds its reply object or its reload function afresh on each render (or on a read that answers the same), so every caller memoising on it re-runs its work, restarts its timers and re-renders on every poll; types, lint and the example case (one fixed render sequence) miss a churn that shows only for some orders of renders and reloads.
  it('hands back the same reply and the same reload until a read answers something new', async () => {
    await fc.assert(
      fc.asyncProperty(level, fc.array(step, { minLength: 1, maxLength: 8 }), (first, steps) => play(first, steps)),
      // A seed of its own: fast-check's default seed reads the real clock, which this app's year-ahead run forbids.
      { numRuns: 60, includeErrorInReport: true, seed: Math.floor(Math.random() * 2 ** 31) },
    );
  });
});
