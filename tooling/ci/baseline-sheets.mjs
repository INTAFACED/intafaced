/**
 * A look baseline's before and after pictures as sheets the CI review can be shown (#11396): the two pictures side by
 * side, the same rows of each, scaled and cut so each sheet is as large as the reviewer's API reads without shrinking it.
 * Failure it prevents: a pull request of 40 re-recorded baselines (intafaced #11414) gave 50 images, over the 20 raw
 * images one review was given, so the review was shown none and could only FAIL it: "the diff can't be reviewed whole".
 *
 * The API's limits (platform.claude.com/docs/en/build-with-claude/vision, read 29 Nov 2026): an image costs
 * ceil(w/28) x ceil(h/28) visual tokens; Claude 4.7 and later shrink one past 2,576 px on its long side or past 4,784
 * tokens; a request with more than 20 images takes none over 3,000 px on a side. So a sheet stays within all three, and a
 * tall page is cut into several sheets, top to bottom, rather than shrunk past reading.
 */
import { encodePng } from './look-gate/png.mjs';

/** The widest sheet, in pixels: a computer pair (2 x 1440) is drawn at 83%, a phone pair (2 x 390) at full size. */
export const SHEET_WIDTH = 2400;
/** The most visual tokens the API reads in one image before shrinking it. */
export const SHEET_TOKENS = 4784;
/** The longest side the API reads in one image before shrinking it. */
export const SHEET_SIDE = 2576;
/** The grey stripe between the before and the after picture, in sheet pixels. */
export const GAP = 12;
const GAP_GREY = [128, 128, 128, 255];

/** What an image of this size costs the reviewer, in the API's visual tokens. */
export const visualTokens = (width, height) => Math.ceil(width / 28) * Math.ceil(height / 28);

/** For each output index along one axis, the source indexes it covers and how much of each (area averaging). */
function weights(from, to) {
  const ratio = from / to;
  const out = [];
  for (let o = 0; o < to; o++) {
    const start = o * ratio;
    const end = Math.min(from, (o + 1) * ratio);
    const taps = [];
    for (let i = Math.floor(start); i < Math.ceil(end); i++) {
      const w = Math.min(end, i + 1) - Math.max(start, i);
      if (w > 0) taps.push([i, w / (end - start)]);
    }
    out.push(taps);
  }
  return out;
}

/** `img` (decoded RGBA) drawn at `width` x `height`, each output pixel the average of the source area it covers. */
export function resizeTo(img, width, height) {
  if (width === img.width && height === img.height) return { width, height, data: new Uint8Array(img.data) };
  const wx = weights(img.width, width);
  const wy = weights(img.height, height);
  const mid = new Float32Array(width * img.height * 4);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < width; x++)
      for (const [i, w] of wx[x]) {
        const s = (y * img.width + i) * 4;
        const d = (y * width + x) * 4;
        for (let c = 0; c < 4; c++) mid[d + c] += img.data[s + c] * w;
      }
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const acc = new Float32Array(width * 4);
    for (const [j, w] of wy[y]) for (let k = 0; k < width * 4; k++) acc[k] += mid[j * width * 4 + k] * w;
    for (let k = 0; k < width * 4; k++) data[y * width * 4 + k] = Math.round(acc[k]);
  }
  return { width, height, data };
}

/** Rows `from` to `from + count - 1` of `img`; rows past its end are its last row (the page's own background). */
function rows(img, from, count) {
  const line = img.width * 4;
  const data = new Uint8Array(line * count);
  const last = img.data.subarray((img.height - 1) * line, img.height * line);
  for (let r = 0; r < count; r++) {
    const y = from + r;
    data.set(y < img.height ? img.data.subarray(y * line, (y + 1) * line) : last, r * line);
  }
  return { width: img.width, height: count, data };
}

/**
 * The sheets for one baseline (pure): `before` and `after` are decoded pictures (decodePng), either one null when the
 * baseline is added or removed. Each sheet draws the same source rows of each picture, left to right, at one scale, and
 * all sheets together cover every row of the taller picture. [{ png, width, height, tokens, from, to, scale }]: `from`
 * and `to` are the first and last source row a sheet draws.
 */
export function baselineSheets({ before = null, after = null }) {
  const panels = [before, after].filter(Boolean);
  if (panels.length === 0) return [];
  const gaps = GAP * (panels.length - 1);
  const sum = panels.reduce((n, p) => n + p.width, 0);
  const scale = Math.min(1, (SHEET_WIDTH - gaps) / sum);
  const widths = panels.map((p) => Math.max(1, Math.round(p.width * scale)));
  const width = widths.reduce((n, w) => n + w, 0) + gaps;
  const sheetRows = Math.min(SHEET_SIDE, Math.floor(SHEET_TOKENS / Math.ceil(width / 28)) * 28);
  const srcRows = Math.max(1, Math.floor(sheetRows / scale));
  const tallest = Math.max(...panels.map((p) => p.height));
  const out = [];
  for (let from = 0; from < tallest; from += srcRows) {
    const count = Math.min(srcRows, tallest - from);
    const height = Math.max(1, Math.min(sheetRows, Math.round(count * scale)));
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set(GAP_GREY, i);
    let x0 = 0;
    panels.forEach((p, k) => {
      const part = resizeTo(rows(p, from, count), widths[k], height);
      for (let y = 0; y < height; y++) data.set(part.data.subarray(y * widths[k] * 4, (y + 1) * widths[k] * 4), (y * width + x0) * 4);
      x0 += widths[k] + GAP;
    });
    out.push({
      png: encodePng({ width, height, data }),
      width,
      height,
      tokens: visualTokens(width, height),
      from,
      to: from + count - 1,
      scale,
    });
  }
  return out;
}
