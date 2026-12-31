// @vitest-environment happy-dom
/** The picture of all markets says the same as the list beside it. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Asset } from '../../plug/markets.ts';
import { Field, type Dot } from './markets-field.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const size = vi.hoisted(() => ({ w: 0, h: 0 }));
vi.mock('../columns/kit.tsx', async (real) => ({
  ...(await real<object>()),
  useSize: () => [{ current: null }, { ...size }],
  Face: () => null,
}));

const partial = <T,>(some: Partial<T>): T => some as T;
const dot = (id: string, day: number, times: number, volume = 1e6): Dot => ({
  a: partial<Asset>({ id, symbol: id, name: id, group: 'crypto', main: `${id}-PERP`, markets: [`${id}-PERP`] }),
  day,
  day24: day,
  times,
  volume,
  closed: null,
  usual: null,
  mine: false,
  in: true,
});

/** What is drawn: the middle of every drop, and each line with the times it stands for. */
async function drawn(dots: readonly Dot[], w: number, h: number) {
  Object.assign(size, { w, h });
  const box = document.createElement('div'),
    root = createRoot(box);
  await act(async () => root.render(<Field dots={dots} on={null} over={null} hover={() => {}} pick={() => {}} paths={null} />));
  const lines = [...box.querySelectorAll<HTMLElement>('.f-lines span')].map((el) => ({
    t: parseInt(el.textContent!, 10) || 1,
    y: parseFloat(el.style.top),
  }));
  const drops = [...box.querySelectorAll<HTMLElement>('.drop')].map((el) => {
    const r = parseFloat(el.style.width) / 2,
      [x, y] = [.../\((.+)px,(.+)px\)/.exec(el.style.transform)!].slice(1).map(Number) as [number, number];
    return { d: dots.find((d) => el.getAttribute('aria-label')!.startsWith(`${d.a.id} `))!, x: x + r, y: y + r, r };
  });
  await act(async () => root.unmount());
  expect(lines.length).toBeGreaterThan(1);
  expect(drops).toHaveLength(dots.length);
  return { lines, drops };
}
const wrong = ({ lines, drops }: Awaited<ReturnType<typeof drawn>>): string[] =>
  drops.flatMap((p) => lines.filter((l) => (p.d.times >= l.t ? p.y >= l.y : p.y <= l.y)).map((l) => `${p.d.a.id} at ${l.t}`));

// Catches: a market that moved 5.6 times its usual day stood below the line "4 times as far" (#19922); only the drawn places tell.
it('keeps every market on its own side of every line', async () => {
  const fall = await drawn([dot('FALL', -0.4, 4.2), dot('BTC', 0.01, 0.8, 1e9), dot('UP', 0.1, 12)], 900, 420);
  expect(wrong(fall)).toEqual([]);
  // and clear of the words on that line, which stand 17 px high
  const four = fall.lines.find((l) => l.t === 4)!,
    fell = fall.drops.find((p) => p.d.a.id === 'FALL')!;
  expect(fell.y + fell.r).toBeLessThanOrEqual(four.y - 17);

  // many of them, which push each other, in a wide field, a small one and a narrow one
  const crowd = Array.from({ length: 160 }, (_, i) =>
    dot(`M${i}`, (i % 3 ? -1 : 1) * 0.002 * (1 + ((i * 37) % 150)), 0.1 + ((i * 53) % 97) / 10, 1e5 * (1 + ((i * 71) % 400)) ** 2),
  );
  for (const [w, h] of [
    [1100, 460],
    [620, 240],
    [360, 300],
  ] as const)
    expect(wrong(await drawn(crowd, w, h)), `${w} × ${h}`).toEqual([]);
});

/** The field as a person meets it: it stays, and only what it shows changes. */
async function stands(dots: readonly Dot[]) {
  const box = document.createElement('div'),
    root = createRoot(box);
  const show = (now: readonly Dot[]) =>
    act(async () => root.render(<Field dots={now} on={null} over={null} hover={() => {}} pick={() => {}} paths={null} />));
  const of = (what: string): HTMLElement[] => [...box.querySelectorAll<HTMLElement>(what)];
  await show(dots);
  return {
    show,
    end: () => act(async () => root.unmount()),
    places: () => of('.drop').map((el) => `${el.getAttribute('aria-label')} ${el.getAttribute('style')}`),
    out: () => of('.drop.out').map((el) => el.getAttribute('aria-label')!.split(' ')[0]),
    names: () => of('.f-name').map((el) => `${el.textContent} ${el.getAttribute('style')}`),
  };
}

// Catches: every press on Coins, Shares or Yours pushed all circles apart again, though none of them moves (#19956).
it('lays the drops once, and another group only changes which of them are lit and named', async () => {
  Object.assign(size, { w: 900, h: 420 });
  const every = Array.from({ length: 220 }, (_, i) =>
    dot(`M${i}`, (i % 3 ? -1 : 1) * 0.002 * (1 + ((i * 37) % 150)), 0.1 + ((i * 53) % 97) / 10, 1e5 * (1 + ((i * 71) % 400)) ** 2),
  );
  const only = (n: number): Dot[] => every.map((d, i) => ({ ...d, in: i % n === 0 }));
  // Only laying the drops takes a logarithm, so this counts how often that ran.
  const laid = vi.spyOn(Math, 'log1p'),
    field = await stands(every),
    places = field.places();
  expect(places).toHaveLength(220);
  expect(laid).toHaveBeenCalled();
  for (const n of [2, 5, 40, 1]) {
    laid.mockClear();
    await field.show(only(n));
    expect(laid, `group of every ${n}`).not.toHaveBeenCalled();
    expect(field.places()).toEqual(places);
    expect(field.out()).toHaveLength(220 - Math.ceil(220 / n));
    // The same as a field that was laid for this group from the start.
    const fresh = await stands(only(n));
    expect(fresh.places()).toEqual(places);
    expect(field.names()).toEqual(fresh.names());
    expect(field.names().length).toBeGreaterThan(0);
    await fresh.end();
  }
  // A market that moved is laid anew, exactly as from the start, and so is another size.
  const moved = every.map((d, i) => (i === 7 ? { ...d, day: 0.31, times: 9.5 } : d));
  laid.mockClear();
  await field.show(moved);
  expect(laid).toHaveBeenCalled();
  let fresh = await stands(moved);
  expect(field.places()).toEqual(fresh.places());
  expect(field.places()).not.toEqual(places);
  await fresh.end();
  size.w = 620;
  await field.show([...moved]);
  fresh = await stands(moved);
  expect(field.places()).toEqual(fresh.places());
  await fresh.end();
  await field.end();
  laid.mockRestore();
});
