import { readdirSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { expect, it } from 'vitest';

const next = new URL('../', import.meta.url);
const read = (name: string): string => readFileSync(new URL(name, next), 'utf8');

/** Every sign a letter file draws. Of the whole WOFF2 format only what leads to its list of signs, which is never packed in a way of its own. */
function signsOf(name: string): Set<number> {
  const file = readFileSync(new URL(name, next));
  let at = 48;
  const long = (): number => {
    let sum = 0;
    for (;;) {
      const byte = file[at++]!;
      sum = sum * 128 + (byte & 127);
      if (byte < 128) return sum;
    }
  };
  let start = -1;
  let before = 0;
  for (let left = file.readUInt16BE(12); left; left--) {
    const flags = file[at++]!;
    const known = flags & 63;
    if (known === 63) at += 4;
    const size = long();
    // `glyf` and `loca` (10 and 11) are packed unless their version is 3, every other table only where its version isn't 0
    const packed = known === 10 || known === 11 ? flags >> 6 !== 3 : flags >> 6 !== 0;
    const held = packed ? long() : size;
    if (known === 0) start = before;
    before += held;
  }
  const map = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20))).subarray(start);
  const signs = new Set<number>();
  for (let i = 0; i < map.readUInt16BE(2); i++) {
    const part = map.subarray(map.readUInt32BE(8 + i * 8));
    if (part.readUInt16BE(0) !== 4) continue;
    const runs = part.readUInt16BE(6);
    for (let run = 0; run < runs; run += 2) {
      const last = part.readUInt16BE(14 + run);
      for (let sign = part.readUInt16BE(16 + runs + run); sign <= last && sign < 0xffff; sign++) signs.add(sign);
    }
  }
  return signs;
}
const faces = readdirSync(next, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.css'))
  .flatMap((name) => [...read(name).matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, one]) => one!.replace(/\s+/g, '')));
const named = (range: string): number[] =>
  range.split(',').flatMap((one) => {
    const [from, to = from] = one
      .slice(2)
      .split('-')
      .map((hex) => parseInt(hex, 16)) as [number, number?];
    return Array.from({ length: to! - from + 1 }, (_, i) => from + i);
  });

// Catches: a large word that falls back to another font for one of its letters, or whose letters come with every page again.
it('writes large words in letters of their own, which hold every first sign', () => {
  expect([...signsOf('base/fonts/inter-large.woff2')].sort()).toEqual([...signsOf('base/fonts/inter-first.woff2')].sort());
  expect(faces.filter((one) => one.includes('/inter-large.woff2')).map((one) => /font-family:([^;]+)/.exec(one)![1])).toEqual([
    'InterLarge',
  ]);
  expect(read('ui/desk/look/tokens.css')).toContain('--large:"Inter Large",var(--font)');
});

// Catches: an accent or a sign that no letter file draws any more, or the small first file that is fetched whole again because it grew.
it.each([
  ['ui/glass/glass', 30_000],
  ['base/fonts/inter', 28_500],
  ['base/fonts/geist', 17_000],
])('%s: the first letters and the rest together are all of them', (file, most) => {
  const [all, first, rest] = [signsOf(`${file}.woff2`), signsOf(`${file}-first.woff2`), signsOf(`${file}-rest.woff2`)];
  expect(all.size).toBeGreaterThan(200);
  expect([...first, ...rest].sort()).toEqual([...all].sort());
  for (const sign of '$1,234.56 −0.98% ¿Cuánto? Año') expect(first.has(sign.codePointAt(0)!), sign).toBe(true);
  expect(readFileSync(new URL(`${file}-first.woff2`, next)).length).toBeLessThan(most);
  const name = file.split('/').at(-1)!;
  const of = (part: string): string[] => faces.filter((one) => one.includes(`/${name}-${part}.woff2`));
  expect(of('first').length).toBeGreaterThan(0);
  const range = /unicode-range:([^;]+)/;
  // Beside every face of the first letters stands the same one of the rest, and only that one names its signs: it is asked for when one of them shows.
  expect(of('rest').map((one) => one.replace(range, '').replace(/;+$/, ''))).toEqual(
    of('first').map((one) => one.replace('-first.', '-rest.').replace(/;+$/, '')),
  );
  for (const one of of('rest')) expect(new Set(named(range.exec(one)![1]!))).toEqual(rest);
});
