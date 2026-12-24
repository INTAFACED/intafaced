/**
 * A square code for a phone's camera, as rows of dark and light. Only what an authenticator's address needs: bytes, middle correction, up to
 * version 15 (412 letters). Null: it is longer than that, and then the page shows the key to type instead.
 */
const PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24],
  BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];

// ---- the field with 256 members that the correction is counted in
const EXP = new Uint8Array(512),
  LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const times = (a: number, b: number): number => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
/** What is sent along so that a scratched code can still be read. */
function correction(data: readonly number[], length: number): number[] {
  let by = [1];
  for (let i = 0; i < length; i++) by = [...by, 0].map((v, j) => v ^ (j ? times(by[j - 1]!, EXP[i]!) : 0));
  const rest = [...data, ...Array.from({ length }, () => 0)];
  for (let i = 0; i < data.length; i++) {
    const first = rest[i]!;
    for (let j = 1; j <= length; j++) rest[i + j]! ^= times(by[j]!, first);
  }
  return rest.slice(data.length);
}

/** How many of its small squares carry data, for a version. */
function room(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const marks = Math.floor(version / 7) + 2;
    n -= (25 * marks - 10) * marks - 55;
    if (version >= 7) n -= 36;
  }
  return Math.floor(n / 8);
}
function marksOf(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2,
    step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2,
    out = [6];
  for (let at = version * 4 + 10; out.length < count; at -= step) out.splice(1, 0, at);
  return out;
}
const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const blank = (size: number): boolean[][] => Array.from({ length: size }, () => Array.from({ length: size }, () => false));

export function squareCode(text: string): readonly (readonly boolean[])[] | null {
  const bytes = [...new TextEncoder().encode(text)],
    fits = (v: number): boolean => 4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= (room(v) - PER_BLOCK[v - 1]! * BLOCKS[v - 1]!) * 8,
    version = PER_BLOCK.findIndex((_, i) => fits(i + 1)) + 1;
  if (!version) return null;
  const size = version * 4 + 17,
    each = PER_BLOCK[version - 1]!,
    blocks = BLOCKS[version - 1]!,
    all = room(version),
    holds = all - each * blocks;

  // ---- the text as bits, then filled up
  const bits: number[] = [],
    put = (value: number, length: number): void => {
      for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, holds * 8 - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, b) => n * 2 + b, 0));
  for (let pad = 0xec; data.length < holds; pad ^= 0xec ^ 0x11) data.push(pad);

  // ---- in blocks that are laid into one another
  const short = blocks - (all % blocks),
    long = Math.floor(all / blocks) - each,
    parts: { data: number[]; fix: number[] }[] = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.slice(at, (at += long + (i < short ? 0 : 1)));
    parts.push({ data: part, fix: correction(part, each) });
  }
  const line: number[] = [];
  for (let i = 0; i <= long; i++) for (const p of parts) if (i < p.data.length) line.push(p.data[i]!);
  for (let i = 0; i < each; i++) for (const p of parts) line.push(p.fix[i]!);

  // ---- the marks a camera finds it by
  const dark = blank(size),
    kept = blank(size),
    set = (x: number, y: number, on: boolean): void => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      dark[y]![x] = on;
      kept[y]![x] = true;
    };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) {
        const d = Math.max(Math.abs(x), Math.abs(y));
        set(cx + x, cy + y, d !== 2 && d !== 4);
      }
  const marks = marksOf(version),
    end = marks.length - 1;
  marks.forEach((cx, i) =>
    marks.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === end) || (i === end && j === 0)) return;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }),
  );
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const word = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const on = ((word >>> i) & 1) === 1,
        a = size - 11 + (i % 3),
        b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
  const sign = (mask: number): void => {
    let rest = mask;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const word = ((mask << 10) | rest) ^ 0x5412,
      bit = (i: number): boolean => ((word >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  sign(0);

  // ---- the data, in a snake from the right
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++)
      for (let j = 0; j < 2; j++) {
        const x = right - j,
          y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
        if (kept[y]![x] || at >= line.length * 8) continue;
        dark[y]![x] = ((line[at >>> 3]! >>> (7 - (at & 7))) & 1) === 1;
        at++;
      }
  }

  // ---- of the eight ways to break up large plain areas, the one that leaves the fewest
  const flip = (mask: number): void => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!kept[y]![x] && MASKS[mask]!(x, y)) dark[y]![x] = !dark[y]![x];
    },
    plainness = (): number => {
      let bad = 0,
        on = 0;
      for (let a = 0; a < size; a++)
        for (const get of [(b: number) => dark[a]![b]!, (b: number) => dark[b]![a]!]) {
          let run = 0;
          for (let b = 0; b < size; b++) {
            run = b && get(b) === get(b - 1) ? run + 1 : 1;
            if (run === 5) bad += 3;
            else if (run > 5) bad++;
          }
        }
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const c = dark[y]![x]!;
          if (c) on++;
          if (x + 1 < size && y + 1 < size && c === dark[y]![x + 1] && c === dark[y + 1]![x] && c === dark[y + 1]![x + 1]) bad += 3;
        }
      return bad + Math.floor(Math.abs((on * 20) / (size * size) - 10)) * 10;
    };
  let best = 0,
    least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    sign(mask);
    const n = plainness();
    if (n < least) {
      least = n;
      best = mask;
    }
    flip(mask);
  }
  flip(best);
  sign(best);
  return dark;
}
