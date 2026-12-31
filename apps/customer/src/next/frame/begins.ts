/**
 * Where the boxes of the desk stand on which everybody begins: `ready('open')` (`ui/desk/boxes/desks.ts`) and `stand` (`ui/desk/boxes/layout.ts`), written
 * once more in a tenth of the bytes, because every page loads the script this is a part of. `frame.test.ts` holds both together, to the pixel.
 */

/** Whole pixels that add up to `room`, shared as `sizes` say: the largest rest gets the first pixel over. */
function parts(room: number, sizes: readonly number[]): number[] {
  const sum = sizes.reduce((a, b) => a + b),
    out = sizes.map((s) => Math.floor((room * s) / sum));
  let left = room - out.reduce((a, b) => a + b);
  for (const [, i] of sizes.map((s, i) => [((room * s) / sum) % 1, i] as const).sort((a, b) => b[0] - a[0])) if (left-- > 0) out[i]!++;
  return out;
}

/** Each box as `[x, y, w, h]`, for a desk of `w` by `h`. None for a window so small that the desk leaves boxes out. */
export function begins(w: number, h: number): number[][] {
  const wide = w >= 1850,
    ultra = w >= 3000,
    many = wide ? 3 : 2,
    fit = (least: number, of: number, most: number): number => Math.round(Math.min(most, Math.max(least, of))),
    rail = wide ? fit(244, (w + 8) * 0.1145, 330) : fit(214, (w + 8) * 0.157, 246),
    ticket = wide ? fit(286, (w + 8) * 0.1172, 344) : fit(264, (w + 8) * 0.193, 295),
    lists = [wide ? fit(243, (w + 8) * 0.105, 295) : fit(218, (w + 8) * 0.16, 260)],
    foot = Math.min(wide ? fit(226, (h + 62) * 0.19, 320) : fit(192, (h + 62) * 0.261, 300), h - 50 - 164 * many),
    bar = wide && foot + 51 + 164 * many <= h ? 47 : 46,
    main = w - ticket - 4,
    high = h - foot - 4,
    left = rail + 4,
    top = bar + 4,
    out: number[][] = [],
    row = (x: number, y: number, tall: number, sizes: readonly number[]): void => {
      for (const s of sizes) {
        out.push([x, y, s, tall]);
        x += s + 4;
      }
    };
  if (w < 1250 || foot < 174) return out;
  if (ultra) lists.push(fit(217, (w + 8) * 0.086, 252));
  row(0, 0, 183, [rail]);
  row(0, 187, high - 187, [rail]);
  row(left, 0, bar, [main - left]);
  // The chart in front, what is open beside it, and the lists.
  const room = main - left - lists.reduce((a, b) => a + b + 4, 4),
    small = Math.max(ultra ? 524 : 260, parts(room, [1000, ultra ? 980 : wide ? 470 : 380])[1]!),
    large = room - small;
  row(left, top, high - top, [large]);
  let y = top;
  for (const tall of parts(high - top - 4 * (many - 1), Array<number>(many).fill(1))) {
    row(left + large + 4, y, tall, ultra ? parts(small - 4, [1, 1]) : [small]);
    y += tall + 4;
  }
  row(left + room + 8, top, high - top, lists);
  const feet = ultra ? [150, 110, 110] : wide ? [165, 100] : [1];
  row(0, high + 4, foot, parts(main - 4 * (feet.length - 1), feet));
  row(main + 4, 0, h, [ticket]);
  return out;
}
