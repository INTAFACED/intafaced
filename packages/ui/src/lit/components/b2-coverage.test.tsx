import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Coverage } from './b2-charts.js';

const DAY = { label: 'ticks', from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' };

function segments(out: string) {
  return [...out.matchAll(/inset-inline-start:([\d.]+)%;inline-size:([\d.]+)%/g)].map((m) => ({
    start: Number(m[1]),
    end: Number(m[1]) + Number(m[2]),
  }));
}

describe('Coverage', () => {
  it('leaves space between two captures separated by a gap (#9999)', () => {
    const out = renderToStaticMarkup(
      <Coverage
        {...DAY}
        ranges={[
          { from: '2026-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' },
          { from: '2026-01-01T00:02:00Z', to: '2026-01-01T00:02:00Z' },
        ]}
      />,
    );
    expect(segments(out)).toHaveLength(2);
    const [first, second] = segments(out);
    expect(first!.end).toBeLessThan(second!.start);
  });

  it('leaves the gap whatever order the ranges come in', () => {
    const out = renderToStaticMarkup(
      <Coverage
        {...DAY}
        ranges={[
          { from: '2026-01-01T00:02:00Z', to: '2026-01-01T00:02:00Z' },
          { from: '2026-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' },
        ]}
      />,
    );
    const [later, earlier] = segments(out);
    expect(earlier!.end).toBeLessThan(later!.start);
  });

  it('keeps a visible sliver for a short range with room after it', () => {
    const out = renderToStaticMarkup(<Coverage {...DAY} ranges={[{ from: '2026-01-01T06:00:00Z', to: '2026-01-01T06:00:00Z' }]} />);
    const [only] = segments(out);
    expect(only!.end - only!.start).toBe(0.5);
  });

  it('draws a long range at its true width', () => {
    const out = renderToStaticMarkup(<Coverage {...DAY} ranges={[{ from: '2026-01-01T00:00:00Z', to: '2026-01-01T12:00:00Z' }]} />);
    const [only] = segments(out);
    expect(only).toEqual({ start: 0, end: 50 });
  });

  it("keeps a capture at the window's end visible, grown back into the gap before it", () => {
    const out = renderToStaticMarkup(<Coverage {...DAY} ranges={[{ from: '2026-01-02T00:00:00Z', to: '2026-01-02T00:00:00Z' }]} />);
    expect(segments(out)).toEqual([{ start: 99.5, end: 100 }]);
  });

  it("keeps a gap open between a capture and one at the window's end", () => {
    const out = renderToStaticMarkup(
      <Coverage
        {...DAY}
        ranges={[
          { from: '2026-01-01T23:58:00Z', to: '2026-01-01T23:58:00Z' },
          { from: '2026-01-02T00:00:00Z', to: '2026-01-02T00:00:00Z' },
        ]}
      />,
    );
    expect(segments(out)).toHaveLength(2);
    const [earlier, last] = segments(out);
    expect(earlier!.end).toBeLessThan(last!.start);
    expect(last!.end).toBe(100);
    expect(last!.end - last!.start).toBeGreaterThan(0);
  });
});
