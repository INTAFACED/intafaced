/**
 * The first two seconds: the eye goes from the desk to the glass in front of it, and back.
 *
 * `enters`  The desk goes out of focus, and in the same movement the pane that stands before it comes into focus: its light, spread wide and faint, gathers
 *           into the thin edge. One number, `z`, says how far the pane still is from where it will rest. Everything on the screen follows it.
 * `answers` The edge of a button is brightest where the pointer is, and the button gives a little under the hand.
 * `grows`   The same pane takes its large size, and now the desk in it comes into focus.
 *
 * What is out of focus is worked out once, before anything moves, as a few small pictures from soft to sharp. The movement itself only fades and scales
 * them, which the graphics chip does alone: a page that is busy building the desk behind it doesn't disturb it, and it needs neither WebGL nor a worker.
 */

/** How long the way in takes until nothing moves, in ms. The words can be read at about half of it. */
export const ENTERS_MS = 920;
export const GROWS_MS = 720;
/** How firmly the pane is held, per second. Critically damped: it sets out softly, lands softly and never swings back. */
const FIRM = 10.4,
  GROWS_FIRM = 10.5;
/** How soft the pane is at first, in px, and how much nearer (larger) it is then. */
const FAR = 30,
  NEARER = 0.075;
/** How soft the desk is in the end on a window 1440 px wide, how much larger, and how its light is raised so that it doesn't go dead. */
const SOFT = 22,
  CLOSER = 0.06,
  LIFT = 1.25,
  COLOUR = 1;
/** What is left of red in the end. Melted into the green beside it, it would turn into a yellow that stands nowhere on the desk. */
const WARM = 0.16,
  /** So bright, 0 to 255, only half of a light is left in the end: no price tag may shine through as a blot. */ LOUD = 105;
/** The pane as the window's own CSS draws it. Whoever changes it there changes it here: the last soft picture has to look like it. */
const GLASS = {
  round: 20,
  behind: { blur: 30, saturate: 0.8, brightness: 1.2 },
  tint: [
    [0, 38, 44, 42, 0.46],
    [0.5, 17, 21, 20, 0.56],
    [1, 14, 18, 17, 0.5],
  ],
  bands: [
    { wide: 4, much: 0.26, saturate: 2.4, brightness: 2.1 },
    { wide: 9, much: 0.13, saturate: 2.4, brightness: 2.1 },
  ],
  rim: [
    [0, 0.52],
    [0.18, 0.16],
    [0.48, 0.07],
    [0.76, 0.09],
    [1, 0.3],
  ],
  turn: 168,
} as const;

/** As light, from 0 to 1: whiter than this nothing stays that is larger than a word. */
const PATCH = 0.07;

type Picture = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap;
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cut = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
const span = (t: number, a: number, b: number): number => cut((t - a) / (b - a));
const smooth = (k: number): number => k * k * (3 - 2 * k);
/** What is left of the way after `s` seconds: from 1 to 0. */
const left = (s: number, firm: number): number => (s <= 0 ? 1 : (1 + firm * s) * Math.exp(-firm * s));
/** The same, and exactly 0 at the end. */
const way = (s: number, firm: number, whole: number): number => {
  const rest = left(whole, firm);
  return s >= whole ? 0 : (left(s, firm) - rest) / (1 - rest);
};
const STEPS = 60;
/** One movement as the browser takes it: the value at every sixtieth of the way. */
const frames = <T>(ms: number, at: (seconds: number) => T): T[] =>
  Array.from({ length: STEPS + 1 }, (_, i) => at(((i / STEPS) * ms) / 1000));
const blurred = (px: number): string => (px < 0.05 ? 'blur(0px)' : `blur(${px.toFixed(2)}px)`);

// ---------------------------------------------------------------- light

/** Light adds up as light, not as the numbers a screen is given: 0 to 255, and back. */
const LIGHT = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const FINE = 2048;
/** By the root of the light, so that the dark, where the eye sees every step, has most of the places. */
const NUMBER = Float32Array.from({ length: FINE + 2 }, (_, i) => {
  const l = (i / FINE) ** 2;
  return 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
});
const number = (l: number): number => {
  const at = Math.sqrt(cut(l)) * FINE,
    i = at | 0;
  return NUMBER[i]! + (NUMBER[i + 1]! - NUMBER[i]!) * (at - i);
};
/** A grain finer than one step, so that a soft dark ground shows no bands. */
const GRAIN = Float32Array.from({ length: 8192 }, () => Math.random() - Math.random());

interface Field {
  w: number;
  h: number;
  /** Red, green and blue as light. */
  of: Float32Array;
}
function softer({ w, h, of }: Field, sigma: number): Field {
  if (sigma < 0.2) return { w, h, of };
  const r = Math.max(1, Math.ceil(sigma * 2.5)),
    k = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))),
    sum = k.reduce((a, b) => a + b);
  for (let i = 0; i < k.length; i++) k[i]! /= sum;
  // Across, and written down the other way round; twice of it is the whole.
  const pass = (from: Float32Array, w: number, h: number): Float32Array => {
    const to = new Float32Array(from.length);
    for (let y = 0; y < h; y++) {
      const row = y * w * 3;
      for (let x = 0; x < w; x++) {
        let a = 0,
          b = 0,
          c = 0;
        for (let i = -r; i <= r; i++) {
          const at = row + (x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i) * 3,
            much = k[i + r]!;
          a += from[at]! * much;
          b += from[at + 1]! * much;
          c += from[at + 2]! * much;
        }
        const at = (x * h + y) * 3;
        to[at] = a;
        to[at + 1] = b;
        to[at + 2] = c;
      }
    }
    return to;
  };
  return { w, h, of: pass(pass(of, w, h), h, w) };
}
function half({ w, h, of }: Field): Field {
  const [W, H] = [w >> 1, h >> 1],
    to = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let c = 0; c < 3; c++) {
        const at = (2 * y * w + 2 * x) * 3 + c;
        to[(y * W + x) * 3 + c] = (of[at]! + of[at + 3]! + of[at + w * 3]! + of[at + w * 3 + 3]!) / 4;
      }
  return { w: W, h: H, of: to };
}
const canvas = (w: number, h: number, name = ''): HTMLCanvasElement => {
  const it = document.createElement('canvas');
  it.width = Math.max(1, Math.round(w));
  it.height = Math.max(1, Math.round(h));
  it.className = name;
  return it;
};
const sizeOf = (p: Picture): [number, number] =>
  p instanceof HTMLImageElement
    ? [p.naturalWidth, p.naturalHeight]
    : p instanceof HTMLVideoElement
      ? [p.videoWidth, p.videoHeight]
      : [p.width, p.height];
/** The picture fills the canvas, cut where it is too long. */
function fills(to: HTMLCanvasElement, p: Picture): CanvasRenderingContext2D {
  const c = to.getContext('2d', { willReadFrequently: true })!,
    [w, h] = sizeOf(p),
    by = Math.max(to.width / w, to.height / h);
  c.imageSmoothingQuality = 'high';
  c.drawImage(p, (to.width - w * by) / 2, (to.height - h * by) / 2, w * by, h * by);
  return c;
}
interface Tone {
  lift: number;
  colour: number;
  /** How far it is on its way to the last picture. */
  k: number;
}
const SEEN = [0, 0, 0];
/** What the screen is given for one place. */
function toned(of: Float32Array, i: number, { lift, colour, k }: Tone): number[] {
  const r = number(of[i]!),
    g = number(of[i + 1]!),
    b = number(of[i + 2]!),
    grey = 0.2126 * r + 0.7152 * g + 0.0722 * b,
    much = lift / (1 + (k * grey) / LOUD);
  // Red that runs into green would stand there as a yellow that is nowhere on the desk: soft, only green and grey are left.
  const less = r + (Math.min(r, b + (g - b) * 0.25) - r) * k;
  SEEN[0] = (grey + (less - grey) * colour) * much;
  SEEN[1] = (grey + (g - grey) * colour) * much;
  SEEN[2] = (grey + (b - grey) * colour) * much;
  return SEEN;
}
/** As a picture. */
function drawn({ w, h, of }: Field, tone: Tone): HTMLCanvasElement {
  const it = canvas(w, h),
    c = it.getContext('2d')!,
    to = c.createImageData(w, h);
  for (let i = 0, at = 0, g = 0; i < of.length; i += 3, at += 4) {
    const seen = toned(of, i, tone),
      grain = GRAIN[g++ & 8191]! * 0.7;
    for (let n = 0; n < 3; n++) to.data[at + n] = seen[n]! + grain;
    to.data[at + 3] = 255;
  }
  c.putImageData(to, 0, 0);
  return it;
}

interface Soft {
  /** From sharp to soft, with how soft each one is in px. The first is the picture itself. */
  readonly layers: readonly { readonly it: HTMLCanvasElement; readonly sigma: number }[];
  readonly last: Field;
}
/** One picture, ever softer. `w` and `h` are the size it is seen at. It stops after every piece of work, so whoever isn't in a hurry lets the page draw between. */
function* softening(p: Picture, w: number, h: number, soft: number, end: Omit<Tone, 'k'>, warm: number): Generator<void, Soft> {
  // It is never larger than the picture itself. The first step is the browser's own: made small and large again, it is a little soft.
  const dpr = Math.min(devicePixelRatio || 1, 2, sizeOf(p)[0] / w),
    sharp = canvas(w * dpr, h * dpr),
    slight = canvas(w / 2.6, h / 2.6),
    by = Math.max(4, w / 360),
    small = canvas(w / by, h / by);
  fills(sharp, p);
  yield;
  // Each from the one before: the picture is unpacked only once.
  fills(slight, sharp);
  yield;
  const { data } = fills(small, sharp).getImageData(0, 0, small.width, small.height),
    first = new Float32Array(small.width * small.height * 3);
  for (let i = 0, at = 0; i < first.length; i += 3, at += 4) {
    first[i] = LIGHT[data[at]!]!;
    first[i + 1] = LIGHT[data[at + 1]!]!;
    first[i + 2] = LIGHT[data[at + 2]!]!;
  }
  let field: Field = { w: small.width, h: small.height, of: first },
    px = by,
    is = by * 0.45;
  const layers = [
    { it: sharp, sigma: 0 },
    { it: slight, sigma: 1.7 },
  ];
  let red = 1;
  yield;
  for (const sigma of [0.19, 0.36, 0.62, 1].map((k) => Math.max(k * soft, k < 0.2 ? by * 0.6 : 0))) {
    while (is / px > 1.5) {
      field = half(field);
      px *= 2;
    }
    const k = sigma / soft,
      of = field.of;
    // What is still white by now is no word but a patch, such as a price tag. It would stay behind as a pale blot.
    if (layers.length > 2)
      for (let i = 0; i < of.length; i += 3) {
        const white = Math.min(of[i]!, of[i + 1]!, of[i + 2]!);
        if (white <= PATCH) continue;
        const less = (PATCH + (white - PATCH) * 0.1) / white;
        of[i]! *= less;
        of[i + 1]! *= less;
        of[i + 2]! *= less;
      }
    // Red goes before it has run into anything.
    const less = Math.max(warm, 1 - k * 3) / red;
    red *= less;
    if (less < 1)
      for (let i = 0; i < of.length; i += 3) {
        const r = of[i]!,
          g = of[i + 1]!,
          b = of[i + 2]!;
        if (r <= g) continue;
        const grey = 0.4 * r + 0.52 * g + 0.08 * b;
        of[i] = grey + (r - grey) * less;
        of[i + 1] = grey + (g - grey) * less;
        of[i + 2] = grey + (b - grey) * less;
      }
    field = softer(field, Math.sqrt(Math.max(0, sigma * sigma - is * is)) / px);
    is = sigma;
    layers.push({ it: drawn(field, { lift: 1 + (end.lift - 1) * k, colour: 1 + (end.colour - 1) * k, k }), sigma });
    yield;
  }
  return { layers, last: field };
}
function softens(...of: Parameters<typeof softening>): Soft {
  const works = softening(...of);
  for (;;) {
    const { done, value } = works.next();
    if (done) return value;
  }
}
/** How much of layer `i` is seen when the picture is `sigma` soft. Each lies on the one before it, so together they are never less than whole. */
const seen = (layers: Soft['layers'], i: number, sigma: number): number => (i ? span(sigma, layers[i - 1]!.sigma, layers[i]!.sigma) : 1);
/** The same over the whole way, for every layer. One that is wholly covered isn't drawn any more. */
const seens = (layers: Soft['layers'], ms: number, sigma: (s: number) => number): number[][] => {
  const all = layers.map((_, i) => frames(ms, (s) => seen(layers, i, sigma(s))));
  return all.map((own, i) =>
    own.map((v, n) => {
      const above = all.slice(i + 1).some((one) => [n - 1, n, n + 1].every((at) => (one[cut(at, 0, STEPS)] ?? 0) >= 1));
      return above ? 0 : v;
    }),
  );
};

// ---------------------------------------------------------------- the pane

/** How much of an edge `d` px away is still seen when the picture is `s` soft: 1 well inside, 0 well outside. */
const EDGE = Float32Array.from({ length: 1201 }, (_, i) => {
  const x = (i - 600) / 200,
    t = 1 / (1 + 0.3275911 * Math.abs(x) * Math.SQRT1_2),
    e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp((-x * x) / 2);
  return 0.5 - (x < 0 ? -e : e) / 2;
});
const edge = (d: number, s: number): number => EDGE[Math.round(cut(d / s, -3, 3) * 200) + 600]!;
/** How far a point is from the edge of a rounded box: less than 0 inside. */
const off = (x: number, y: number, w: number, h: number, r: number): number => {
  const a = Math.abs(x) - w / 2 + r,
    b = Math.abs(y) - h / 2 + r;
  return (a > 0 && b > 0 ? Math.sqrt(a * a + b * b) : Math.max(a, b)) - r;
};
const between = (stops: readonly (readonly number[])[], at: number, i: number): number => {
  let n = 1;
  while (n < stops.length - 1 && stops[n]![0]! < at) n++;
  const [a, b] = [stops[n - 1]!, stops[n]!];
  return a[i]! + (b[i]! - a[i]!) * span(at, a[0]!, b[0]!);
};
interface Shade {
  y: number;
  blur: number;
  spread: number;
  much: number;
}
const shadesOf = (css: string): Shade[] =>
  [...css.matchAll(/rgba?\(([^)]+)\)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+(-?[\d.]+)px/g)].map((m) => ({
    much: Number(m[1]!.split(/[,/]/)[3] ?? 1),
    y: Number(m[3]),
    blur: Number(m[4]),
    spread: Number(m[5]),
  }));

const ROOM = 130;
/** Where the light on the edge comes to rest: there the edge is brightest anyway. */
const LIGHT_AT = { top: 0.24, foot: 0.8 };
/** The pane as it looks `sigma` px out of focus, with everything around it that it darkens. `lit` tells what colour stands behind it. */
function pane(
  w: number,
  h: number,
  sigma: number,
  shades: readonly Shade[],
  lit: (x: number, y: number) => ArrayLike<number>,
  /** The light on the edge: how far from its place, as a part of the width, and how strong. */
  slides: number,
  much: number,
): HTMLCanvasElement {
  const dpr = Math.min(devicePixelRatio || 1, 2),
    by = 1 + (NEARER * sigma) / FAR,
    turn = (GLASS.turn * Math.PI) / 180,
    dx = Math.sin(turn),
    dy = -Math.cos(turn),
    long = Math.abs(w * dx) + Math.abs(h * dy),
    s = Math.max(sigma, 0.32),
    // Light that is spread is still the same light. On a screen it would be lost in the dark, so some of it is given back.
    more = 1 + sigma * 0.42,
    rims = Float32Array.from({ length: 257 }, (_, i) => between(GLASS.rim, i / 256, 1)),
    casts = shades.map((one) => ({ ...one, S: Math.hypot(sigma, one.blur / 2, 0.3) })),
    bands = GLASS.bands;

  /** So much of it from `x0`, `y0` on, `px` from one point to the next. */
  const points = (px: number, x0: number, y0: number, W: number, H: number): ImageData => {
    const to = new ImageData(W, H),
      { data } = to;
    for (let y = 0, at = 0; y < H; y++) {
      const Y = ((y + y0 + 0.5) * px - ROOM - h / 2) / by,
        down = cut(Y / h + 0.5),
        tint = between(GLASS.tint, down, 4),
        tr = between(GLASS.tint, down, 1) * tint,
        tg = between(GLASS.tint, down, 2) * tint,
        tb = between(GLASS.tint, down, 3) * tint,
        foot = Y > 0,
        light = Math.abs(Y) < h / 2 - 40 ? 0 : much * (foot ? 0.5 : 0.85),
        lightAt = (foot ? LIGHT_AT.foot - slides : LIGHT_AT.top + slides) * w,
        reach = foot ? 150 : 190;
      for (let x = 0; x < W; x++, at += 4) {
        const X = ((x + x0 + 0.5) * px - ROOM - w / 2) / by,
          d = off(X, Y, w, h, GLASS.round),
          inside = edge(d, s);
        let dark = 0;
        if (inside < 0.999)
          for (let i = 0; i < casts.length; i++) {
            const one = casts[i]!,
              a = one.much * edge(off(X, Y - one.y, w + 2 * one.spread, h + 2 * one.spread, GLASS.round + one.spread), one.S);
            dark += a - dark * a;
          }
        const a = inside + dark * (1 - inside);
        if (a < 0.002) continue;
        let r = 0,
          g = 0,
          b = 0;
        if (inside > 0.001) {
          const back = lit(cut(X / w + 0.5), down);
          r = back[0]! * (1 - tint) + tr;
          g = back[1]! * (1 - tint) + tg;
          b = back[2]! * (1 - tint) + tb;
          // The glass is thicker at its edge: brighter, and richer in what it shows.
          for (let i = 0; i < bands.length; i++) {
            const band = bands[i]!,
              part = (band.much * (inside - edge(d + band.wide, s))) / inside;
            if (part < 0.001) continue;
            const grey = (0.2126 * r + 0.7152 * g + 0.0722 * b) * (1 - band.saturate),
              r1 = cut((grey + r * band.saturate) * band.brightness, 0, 255),
              g1 = cut((grey + g * band.saturate) * band.brightness, 0, 255),
              b1 = cut((grey + b * band.saturate) * band.brightness, 0, 255);
            r += (r1 - r) * part;
            g += (g1 - g) * part;
            b += (b1 - b) * part;
          }
          const thin = inside - edge(d + 1, s),
            shine =
              thin < 0.0005
                ? 0
                : cut(
                    (rims[(cut((X * dx + Y * dy) / long + 0.5) * 256) | 0]! + light * cut(1 - Math.abs(X + w / 2 - lightAt) / reach)) *
                      thin *
                      more,
                  );
          r = r * inside * (1 - shine) + 255 * shine;
          g = g * inside * (1 - shine) + 255 * shine;
          b = b * inside * (1 - shine) + 255 * shine;
        }
        const grain = GRAIN[(at >> 2) & 8191]! * 0.7;
        data[at] = r / a + grain;
        data[at + 1] = g / a + grain;
        data[at + 2] = b / a + grain;
        data[at + 3] = a * 255;
      }
    }
    return to;
  };

  const [W, H] = [w + 2 * ROOM, h + 2 * ROOM],
    fine = Math.max(1 / dpr, sigma / 2),
    coarse = Math.max(4, fine),
    [cw, ch] = [Math.ceil(W / coarse), Math.ceil(H / coarse)],
    all = canvas(cw, ch);
  all.getContext('2d')!.putImageData(points(coarse, 0, 0, cw, ch), 0, 0);
  if (fine > 3) return stretched(all, (cw * coarse) / W, (ch * coarse) / H);
  // Only the edge has anything fine in it. The rest is as smooth from a few points.
  const it = canvas(W / fine, H / fine),
    c = it.getContext('2d')!,
    [out, deep] = [3 * s + 3, 3 * s + 17];
  c.imageSmoothingQuality = 'high';
  c.drawImage(all, 0, 0, (cw * coarse) / fine, (ch * coarse) / fine);
  const at = (v: number): number => Math.round(v / fine),
    [l, t, r, b] = [at(ROOM - out), at(ROOM - out), at(ROOM + w + out), at(ROOM + h + out)],
    [L, T, R, B] = [at(ROOM + deep), at(ROOM + deep), at(ROOM + w - deep), at(ROOM + h - deep)];
  for (const [x, y, x1, y1] of [
    [l, t, r, T],
    [l, B, r, b],
    [l, T, L, B],
    [R, T, r, B],
  ] as const)
    c.putImageData(points(fine, x, y, x1 - x, y1 - y), x, y);
  return it;
}
/** Its last points reach a little beyond the place it fills. */
function stretched(it: HTMLCanvasElement, x: number, y: number): HTMLCanvasElement {
  it.style.width = `${x * 100}%`;
  it.style.height = `${y * 100}%`;
  return it;
}

// ---------------------------------------------------------------- what the glass shows

/** What a filter of the browser makes of a colour. */
const filtered = (
  r: number,
  g: number,
  b: number,
  { saturate, brightness }: { saturate: number; brightness: number },
): [number, number, number] => {
  const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r, g, b].map((v) => cut((grey + (v - grey) * saturate) * brightness, 0, 255)) as [number, number, number];
};
/**
 * The desk as the glass shows it, for the pane and its two edges, worked out once. Behind a filter the browser would work it out anew for every picture for as
 * long as anything moves there, and the soft desk always drifts. So each of them has its own copy of the ground, which moves with the ground.
 */
function copies({ w, h, of }: Field, wide: number, size: number): HTMLElement[] {
  const seen = new Float32Array(of.length);
  for (let i = 0; i < of.length; i += 3) seen.set(toned(of, i, { lift: LIFT, colour: COLOUR, k: 1 }), i);
  const behind = softer({ w, h, of: seen }, ((GLASS.behind.blur * size) / (1 + CLOSER) / wide) * w).of;
  return [null, ...GLASS.bands].map((band) => {
    const shows = (r: number, g: number, b: number): [number, number, number] => {
        const pane = filtered(r, g, b, GLASS.behind);
        return band ? filtered(...pane, band) : pane;
      },
      it = canvas(w, h),
      c = it.getContext('2d')!,
      to = c.createImageData(w, h);
    for (let i = 0, at = 0, g = 0; i < behind.length; i += 3, at += 4) {
      const grain = GRAIN[g++ & 8191]! * 0.7;
      shows(behind[i]!, behind[i + 1]!, behind[i + 2]!).forEach((v, n) => (to.data[at + n] = v + grain));
      to.data[at + 3] = 255;
    }
    c.putImageData(to, 0, 0);
    const all = document.createElement('span'),
      page = document.createElement('span'),
      ground = document.createElement('span'),
      holds = document.createElement('span'),
      shade = document.createElement('i'),
      tint = document.createElement('u');
    all.className = 'en-behind';
    ground.className = 'en-copy';
    holds.className = 'en-holds';
    holds.style.scale = String(1 + CLOSER);
    shade.className = 'ar-shade';
    tint.style.background = `linear-gradient(178deg, ${GLASS.tint
      .map(
        ([at, r, g, b, much]) =>
          `rgba(${(band ? filtered(r, g, b, band) : [r, g, b]).map((v) => v.toFixed(1)).join(', ')}, ${much}) ${at * 100}%`,
      )
      .join(', ')})`;
    holds.append(it);
    ground.append(holds);
    page.append(ground, shade);
    all.append(page, tint);
    return all;
  });
}
/** Each copy is as large as the page and lies where the page lies, whatever size the window has. */
function lies(all: readonly HTMLElement[]): void {
  for (const one of all) {
    const glass = one.closest<HTMLElement>('.ar-window'),
      at = one.closest('.ar')?.getBoundingClientRect(),
      page = one.firstElementChild as HTMLElement;
    if (!glass?.offsetWidth || !at) continue;
    const size = glass.currentCSSZoom ?? glass.getBoundingClientRect().width / glass.offsetWidth;
    Object.assign(page.style, { zoom: String(1 / size), width: `${at.width}px`, height: `${at.height}px` });
  }
}

// ---------------------------------------------------------------- the way in

/** What stands behind the glass moves a little against the hand, so one feels that it is behind it. */
function leans(grounds: readonly HTMLElement[]): () => void {
  const off = new AbortController(),
    is = [0, 0],
    to = [0, 0];
  let runs = 0,
    before = 0;
  const draw = (now: number): void => {
    const by = 1 - Math.exp(-Math.min(0.05, (now - before) / 1000 || 0.016) * 4.5);
    before = now;
    for (const i of [0, 1]) is[i]! += (to[i]! - is[i]!) * by;
    for (const one of grounds) one.style.translate = `${is[0]!.toFixed(2)}px ${is[1]!.toFixed(2)}px`;
    runs = Math.hypot(to[0]! - is[0]!, to[1]! - is[1]!) > 0.02 ? requestAnimationFrame(draw) : 0;
  };
  addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      to[0] = (0.5 - e.clientX / innerWidth) * 16;
      to[1] = (0.5 - e.clientY / innerHeight) * 10;
      if (runs) return;
      before = performance.now();
      runs = requestAnimationFrame(draw);
    },
    { signal: off.signal, passive: true },
  );
  return () => {
    off.abort();
    cancelAnimationFrame(runs);
  };
}

// At this width even the sharpest opening frame would be stretched at least threefold.
// The early welcome and React share the static, resolution-independent background in first.css.
export const wideWelcome = (): boolean => innerWidth >= 2560;

export interface Enters {
  /** What fills the window. The desk's pictures go in as its first child. */
  readonly root: HTMLElement;
  /** What the person sees at this moment, sharp and as large as the window. */
  readonly desk: Picture;
  /** The window at its place and in its small size: `<i class="pane">`, `edge`, `rim`, then what lies on it. */
  readonly glass: HTMLElement;
  /** What lies on it: the welcome, whole. */
  readonly words: HTMLElement;
  /** The darker margin of the ground, if there is one. */
  readonly shade?: HTMLElement | null;
  /** Nothing stood there before: then the desk first comes out of the dark. Without it, it stands from the first moment on, as after the film. */
  readonly dark?: boolean;
}
export interface Way {
  /** Fulfilled once nothing moves. */
  readonly rests: Promise<void>;
  /** Somebody can't wait: it stands, within a tenth of a second. */
  finish(): void;
  /** Takes away everything this put on the page. */
  off(): void;
}

export function enters({ root, desk, glass, words, shade, dark }: Enters): Way {
  const at = root.getBoundingClientRect(),
    is = glass.getBoundingClientRect(),
    // The window has a size of its own, the page may have another: what is drawn on the pane is in the window's px.
    [w, h] = [glass.offsetWidth, glass.offsetHeight],
    ground = document.createElement('div'),
    holds = document.createElement('div'),
    runs: Animation[] = [];
  ground.className = 'en-ground';
  holds.className = 'en-holds';
  ground.append(holds);
  // On a wide screen the desk is larger, so it takes more to make it as soft.
  const softest = SOFT * cut(at.width / 1440, 0.85, 2.4),
    soft = softens(desk, at.width, at.height, softest, { lift: LIFT, colour: COLOUR }, WARM);
  if (calm()) {
    // No movement: the soft desk and the window, there in a moment.
    holds.append(soft.layers.at(-1)!.it);
    holds.style.scale = String(1 + CLOSER);
    root.prepend(ground);
    const all = [ground, glass].map((one) => one.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' }));
    return {
      rests: Promise.allSettled(all.map((one) => one.finished)).then(() => undefined),
      finish: () => all.forEach((one) => one.finish()),
      off: () => ground.remove(),
    };
  }
  holds.append(...soft.layers.map(({ it }) => it));

  // What stands behind the glass, as the glass shows it.
  const { last } = soft,
    [cols, rows] = [24, 18],
    lights = new Float32Array(cols * rows * 3);
  {
    const few: Field = { w: cols, h: rows, of: lights };
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const X = (is.left - at.left + (is.width * (x + 0.5)) / cols) / at.width - 0.5,
          Y = (is.top - at.top + (is.height * (y + 0.5)) / rows) / at.height - 0.5,
          i = Math.round(cut(Y / (1 + CLOSER) + 0.5) * (last.h - 1)) * last.w + Math.round(cut(X / (1 + CLOSER) + 0.5) * (last.w - 1));
        for (let c = 0; c < 3; c++) lights[(y * cols + x) * 3 + c] = last.of[i * 3 + c]!;
      }
    const { of } = softer(few, (GLASS.behind.blur / w) * cols),
      { saturate, brightness } = GLASS.behind;
    for (let i = 0; i < of.length; i += 3) {
      const [r, g, b] = toned(of, i, { lift: LIFT, colour: COLOUR, k: 1 }) as [number, number, number],
        grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      [r, g, b].forEach((v, c) => (lights[i + c] = cut((grey + (v - grey) * saturate) * brightness, 0, 255)));
    }
  }
  const colour = [0, 0, 0],
    lit = (x: number, y: number): number[] => {
      const [X, Y] = [cut(x * cols - 0.5, 0, cols - 1.001), cut(y * rows - 0.5, 0, rows - 1.001)],
        [i, j] = [X | 0, Y | 0],
        [a, b] = [X - i, Y - j],
        n = (j * cols + i) * 3;
      for (let c = 0; c < 3; c++)
        colour[c] =
          (lights[n + c]! * (1 - a) + lights[n + 3 + c]! * a) * (1 - b) +
          (lights[n + cols * 3 + c]! * (1 - a) + lights[n + cols * 3 + 3 + c]! * a) * b;
      return colour;
    };

  const cast = document.createElement('i'),
    stack = document.createElement('div'),
    glint = document.createElement('i'),
    shadow = getComputedStyle(glass).boxShadow,
    shades = shadesOf(shadow),
    softs = [FAR, 18, 11, 6.6, 4, 2.3, 1.25, 0.5];
  cast.className = 'en-cast';
  cast.style.boxShadow = shadow;
  stack.className = 'en-stack';
  stack.style.inset = `${-ROOM}px`;
  glint.className = 'en-glint';
  glint.append(document.createElement('u'), document.createElement('u'));
  const whole = ENTERS_MS / 1000,
    // It is already on its way in the first picture: the desk's own is a little soft, and a rest there would show it as a jerk.
    z = (s: number): number => way(s ? s + 0.022 : 0, FIRM, whole),
    // The light on the edge slides to its place as the pane comes to lie flat: along the top one way, along the foot the other.
    slides = (s: number): number => 0.6 * way(s - 0.08, 6.6, whole - 0.08),
    shines = (s: number): number => smooth(span(s, 0.1, 0.4)) * (1 - smooth(span(s, 0.56, whole))),
    when = (sigma: number): number => {
      let [a, b] = [0, whole];
      for (let i = 0; i < 20; i++) {
        const half = (a + b) / 2;
        if (FAR * z(half) > sigma) a = half;
        else b = half;
      }
      return a;
    };
  const panes = softs.map((sigma, i) => {
    const s = when(sigma);
    // Once the edge is thin, the light on it is one that really moves.
    return pane(w, h, sigma, shades, lit, slides(s), i === softs.length - 1 ? 0 : shines(s));
  });
  stack.append(...panes);
  const own = [...glass.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one.tagName === 'I');
  glass.prepend(cast);
  (own.at(-1) ?? cast).after(stack, glint);
  glass.classList.add('en-comes');
  root.prepend(ground);
  const behind = copies(last, at.width, is.width / w),
    grounds = [ground, ...behind.map((one) => one.querySelector<HTMLElement>('.en-copy')!)],
    fits = (): void => void requestAnimationFrame(() => lies(behind));
  own.slice(0, behind.length).forEach((one, i) => one.prepend(behind[i]!));
  glass.dataset['lit'] = '';
  lies(behind);
  addEventListener('resize', fits);

  const run = (el: HTMLElement, what: PropertyIndexedKeyframes, ms = ENTERS_MS): void =>
    void runs.push(el.animate(what, { duration: ms, fill: 'both', easing: 'linear' }));
  // The desk.
  run(holds, { scale: frames(ENTERS_MS, (s) => 1 + CLOSER * (1 - z(s))) });
  const opaque = seens(soft.layers, ENTERS_MS, (s) => softest * (1 - z(s)));
  soft.layers.forEach(({ it }, i) => run(it, { opacity: opaque[i]! }));
  if (dark) run(ground, { opacity: frames(ENTERS_MS, (s) => smooth(span(s, 0, 0.2))) });
  if (shade) run(shade, { opacity: frames(ENTERS_MS, (s) => 1 - z(s)) });
  // The pane: from one picture to the next by how soft it is, and the real one under the last of them.
  const FROM = 0.72;
  run(stack, { opacity: frames(ENTERS_MS, (s) => smooth(span(s, 0, 0.16)) * (1 - smooth(span(s / whole, FROM, 0.94)))) });
  run(cast, { opacity: frames(ENTERS_MS, (s) => smooth(span(s / whole, FROM, 0.94))) });
  panes.forEach((it, i) =>
    run(it, {
      opacity: frames(ENTERS_MS, (s) => {
        const sigma = Math.max(FAR * z(s), softs.at(-1)!),
          to = (n: number): number => Math.log(softs[n]!);
        const next = i + 1 < softs.length ? span(-Math.log(sigma), -to(i), -to(i + 1)) : 0,
          here = i ? span(-Math.log(sigma), -to(i - 1), -to(i)) : 1;
        return here * (1 - next);
      }),
    }),
  );
  for (const one of own) {
    const much = getComputedStyle(one).opacity;
    runs.push(
      one.animate(
        [
          // Not quite nothing, so it is drawn long before it is seen.
          { opacity: 0.001, offset: 0 },
          { opacity: 0.001, offset: FROM - 0.02 },
          { opacity: much, offset: FROM - 0.02 },
          { opacity: much, offset: 1 },
        ],
        { duration: ENTERS_MS, fill: 'both' },
      ),
    );
  }
  // The words lie on the pane. A blur that changes can't be left to the graphics chip, so here too one picture gives way to the next.
  const soften = [15, 8.4, 4.6, 2.5, 1.2],
    inks = document.createElement('div');
  inks.className = 'en-words';
  inks.ariaHidden = 'true';
  inks.inert = true;
  inks.append(
    ...soften.map((px) => {
      const it = words.cloneNode(true) as HTMLElement;
      it.removeAttribute('id');
      for (const one of it.querySelectorAll('[id]')) one.removeAttribute('id');
      it.style.filter = `blur(${px}px)`;
      return it;
    }),
  );
  words.after(inks);
  const sharpness = (s: number): number => -Math.log(Math.max(FAR * 0.6 * z(s), 1e-3)),
    comes = (n: number): [number, number] => [-Math.log(soften[n - 1]!), n < soften.length ? -Math.log(soften[n]!) : -Math.log(0.35)],
    part = (s: number, n: number): number => (n ? span(sharpness(s), ...comes(n)) : 1);
  run(inks, { scale: frames(ENTERS_MS, (s) => 1 + NEARER * z(s)), opacity: frames(ENTERS_MS, (s) => smooth(span(s, 0.02, 0.26))) });
  [...inks.children].forEach((one, i) =>
    run(one as HTMLElement, {
      opacity: frames(ENTERS_MS, (s) => {
        // The real words come over the last one. Where both lie on each other only one is seen, so it goes a little later than they come: together they are always as bright.
        const k = part(s, i + 1),
          goes = i < soften.length - 1 ? k : 1 - (1 - k) / (1 - 0.72 * k);
        return part(s, i) * (1 - goes);
      }),
    }),
  );
  run(words, { scale: frames(ENTERS_MS, (s) => 1 + NEARER * z(s)), opacity: frames(ENTERS_MS, (s) => part(s, soften.length)) });
  const [thick, thin] = [Math.log(softs.at(-2)!), Math.log(softs.at(-1)!)];
  [...glint.children].forEach((one, i) =>
    run(one as HTMLElement, {
      translate: frames(ENTERS_MS, (s) => `${(((i ? -1 : 1) * 100 * slides(s)) / 3).toFixed(3)}% 0`),
      opacity: frames(ENTERS_MS, (s) => shines(s) * span(-Math.log(Math.max(FAR * z(s), 1e-3)), -thick, -thin)),
    }),
  );

  let over = false,
    stops = (): void => undefined;
  const rest = (): void => {
    if (over) return;
    over = true;
    // The pictures it no longer needs go; the soft desk stays and begins to drift.
    glass.classList.remove('en-comes');
    for (const one of [cast, stack, glint, inks]) one.remove();
    for (const { it } of soft.layers.slice(0, -1)) it.remove();
    holds.style.scale = String(1 + CLOSER);
    for (const one of runs) one.cancel();
    for (const one of grounds) one.classList.add('en-drifts');
    stops = leans(grounds);
  };
  // Everything lies there and is drawn once before anything moves: the first picture is the dearest, and in the middle of the way it would be missed.
  for (const one of runs) one.pause();
  const goes = (): void => {
    clearTimeout(late);
    if (!over) for (const one of runs) if (one.playState === 'paused') one.play();
  };
  // Nothing is drawn where nobody looks, and that must not hold it up.
  const late = setTimeout(goes, 250);
  requestAnimationFrame(() => requestAnimationFrame(goes));
  return {
    rests: Promise.allSettled(runs.map((one) => one.finished)).then(rest),
    finish() {
      // What is left of the way in a tenth of a second, however much it is.
      for (const one of runs) {
        const to = Number(one.effect?.getComputedTiming().endTime ?? 0) - Number(one.currentTime ?? 0);
        if (to > 100) one.playbackRate = to / 100;
      }
    },
    off() {
      clearTimeout(late);
      rest();
      stops();
      removeEventListener('resize', fits);
      ground.remove();
      for (const one of behind) {
        one.closest<HTMLElement>('.ar-window')?.removeAttribute('data-lit');
        one.remove();
      }
    },
  };
}

/**
 * The app draws its own window over the first one. The soft desk goes along into it, in the middle of its drift, so nobody sees that one took the place
 * of the other. Call it once the way in has come to rest.
 */
export function carries(from: ParentNode, to: HTMLElement): void {
  const ground = from.querySelector<HTMLElement>('.en-ground');
  if (!ground) return;
  const moves = (one: HTMLElement, into: Element): void => {
    const times = one.getAnimations({ subtree: true }).map((run) => run.currentTime);
    into.prepend(one);
    one.getAnimations({ subtree: true }).forEach((run, i) => (run.currentTime = times[i] ?? null));
  };
  const glass = to.querySelector<HTMLElement>('.ar-window'),
    behind = [...from.querySelectorAll<HTMLElement>('.en-behind')];
  moves(ground, to);
  if (!glass || !behind.length) return;
  behind.forEach((one, i) => moves(one, glass.children[i]!));
  glass.dataset['lit'] = '';
  lies(behind);
}

// ---------------------------------------------------------------- the button

const REACH = 120;
/** The button's edge answers the pointer, from a little before it is there, and gives under the hand. The glass it lies on gives with it. */
export function answers(button: HTMLElement, glass?: HTMLElement | null): () => void {
  const light = document.createElement('i');
  light.className = 'en-light';
  light.append(document.createElement('u'));
  button.classList.add('en-answers');
  button.prepend(light);
  const off = new AbortController(),
    { signal } = off,
    is = { x: 0, y: 0, near: 0 },
    to = { ...is };
  let runs = 0,
    before = 0;
  const draw = (now: number): void => {
    const s = Math.max(0, now - before) / 1000,
      still = calm();
    before = now;
    // The light has a little weight: it follows the hand and isn't glued to it. It goes more slowly than it comes.
    const by = still ? 1 : 1 - Math.exp(-s * 26),
      much = still ? 1 : 1 - Math.exp(-s * (to.near > is.near ? 20 : 9));
    is.x += (to.x - is.x) * by;
    is.y += (to.y - is.y) * by;
    is.near += (to.near - is.near) * much;
    const rests = Math.abs(to.near - is.near) < 0.002 && Math.hypot(to.x - is.x, to.y - is.y) < 0.05;
    if (rests) Object.assign(is, to);
    light.style.setProperty('--x', `${is.x.toFixed(2)}px`);
    light.style.setProperty('--y', `${is.y.toFixed(2)}px`);
    light.style.setProperty('--near', is.near.toFixed(3));
    runs = rests ? 0 : requestAnimationFrame(draw);
  };
  const goes = (): void => {
    if (runs) return;
    before = performance.now();
    runs = requestAnimationFrame(draw);
  };
  const moves = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const r = button.getBoundingClientRect();
    if (!r.width) return;
    const size = r.width / button.offsetWidth,
      [x, y] = [(e.clientX - r.left) / size, (e.clientY - r.top) / size],
      away = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
    to.near = away ? 0.62 * (1 - away / REACH) ** 2 * Number(away < REACH) : 1;
    if (is.near < 0.01) [is.x, is.y] = [x, y];
    [to.x, to.y] = [x, y];
    if (to.near || is.near) goes();
  };
  const leaves = (): void => {
    to.near = 0;
    goes();
  };
  addEventListener('pointermove', moves, { signal, passive: true });
  document.documentElement.addEventListener('pointerleave', leaves, { signal });
  const gives = (down: boolean) => (): void => {
    button.classList.toggle('en-down', down);
    glass?.classList.toggle('en-down', down);
  };
  button.addEventListener('pointerdown', gives(true), { signal });
  for (const one of ['pointerup', 'pointercancel', 'blur'] as const) addEventListener(one, gives(false), { signal });
  return () => {
    off.abort();
    cancelAnimationFrame(runs);
    gives(false)();
    button.classList.remove('en-answers');
    light.remove();
  };
}

// ---------------------------------------------------------------- the pane grows

export interface Grows {
  readonly glass: HTMLElement;
  /** The pane's size before, in its own px. It already has the new one. */
  readonly from: readonly [number, number];
  /** What stood on it, and the large page with the desk in it and the words under that. */
  readonly hello: HTMLElement;
  readonly page: HTMLElement;
  readonly screen: HTMLElement;
  readonly bar: HTMLElement;
  /** From `ahead`: the page's first picture out of focus. Without it the desk only becomes brighter. */
  readonly soft?: Ahead | null;
  /** The large window closes into the small one again. */
  readonly back?: boolean;
}
/** The page's first picture, ever softer. Made while the welcome stands there and nothing moves. */
export interface Ahead {
  readonly layers: Soft['layers'];
  readonly veil: HTMLElement;
}
/** In small pieces, with a picture of the screen between any two. Null: `on` said that nobody needs it any more. */
export async function ahead(first: Picture, w: number, h: number, on: () => boolean): Promise<Ahead | null> {
  const works = softening(first, w, h, 20, { lift: 1.12, colour: 0.8 }, 0.3);
  for (;;) {
    const { done, value } = works.next();
    if (done) {
      const veil = document.createElement('div');
      veil.className = 'en-veil';
      veil.append(...value.layers.map(({ it }) => it));
      return { layers: value.layers, veil };
    }
    await new Promise((next) => setTimeout(next, 20));
    if (!on()) return null;
  }
}

/** More than this never passes between two pictures of the way. */
const LATE_MS = 50;
export function grows({ glass, from, hello, page, screen, bar, soft, back }: Grows): Way {
  const runs: Animation[] = [],
    [w, h] = [glass.offsetWidth, glass.offsetHeight],
    [W, H] = back ? from : [w, h],
    [a, b] = back ? [w, h] : from,
    whole = GROWS_MS / 1000,
    /** How large it is: 0 the small one, 1 the large one. */
    k = (s: number): number => (back ? way(s, GROWS_FIRM, whole) : 1 - way(s, GROWS_FIRM, whole)),
    run = (el: HTMLElement, what: PropertyIndexedKeyframes): void =>
      void runs.push(el.animate(what, { duration: GROWS_MS, fill: 'both', easing: 'linear' }));
  if (calm()) {
    const all = [back ? hello : page].map((one) => one.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' }));
    return {
      rests: Promise.allSettled(all.map((one) => one.finished)).then(() => undefined),
      finish: () => all.forEach((one) => one.finish()),
      off: () => undefined,
    };
  }
  // The desk in it stands still while the window opens. With sizes between two points of the screen it would tremble, so there are only whole ones, the same
  // number on either side, and nothing between one and the next.
  // Not measured on the pane: it is still coming back from the press, and so a little smaller than it is.
  const size = glass.currentCSSZoom ?? (Number(getComputedStyle(glass).zoom) || 1),
    point = 2 / (size * (devicePixelRatio || 1)),
    fine = Math.ceil(GROWS_MS / 4),
    sizes = Array.from({ length: fine + 1 }, (_, i) => {
      const much = k((i / fine) * whole),
        snap = (from: number, to: number): number => (i === fine ? to : to + Math.round(((from - to) * (1 - much)) / point) * point);
      return [snap(a, W), snap(b, H)] as const;
    }),
    steps = (el: HTMLElement, what: PropertyIndexedKeyframes): void =>
      void runs.push(el.animate({ ...what, easing: 'step-end' }, { duration: GROWS_MS, fill: 'both' }));
  steps(glass, { width: sizes.map(([x]) => `${x.toFixed(3)}px`), height: sizes.map(([, y]) => `${y.toFixed(3)}px`) });
  // What lies on it is placed at half of the pane, and half of an odd size is rounded when it is drawn. So it gets one place for the whole way, which is whole
  // on every screen, and is moved from there by exactly what is missing.
  const places = [W, H].map((x) => (4 * Math.floor((x * size) / 8)) / size) as [number, number];
  for (const one of [hello, page])
    steps(one, {
      left: [`${places[0]}px`, `${places[0]}px`],
      top: [`${places[1]}px`, `${places[1]}px`],
      translate: sizes.map(([x, y]) => `${(x / 2 - places[0]).toFixed(3)}px ${(y / 2 - places[1]).toFixed(3)}px`),
    });
  // The words go out of focus where they stand.
  const gone = (s: number): number => (back ? 1 - smooth(span(s, 0.22, 0.52)) : smooth(span(s, 0, 0.17)));
  run(hello, {
    opacity: frames(GROWS_MS, (s) => 1 - gone(s)),
    filter: frames(GROWS_MS, (s) => blurred(12 * gone(s))),
    scale: frames(GROWS_MS, (s) => 1 + 0.05 * gone(s)),
  });
  run(page, { opacity: [1, 1] });
  // The desk stands in the pane at once, as far as the pane goes, and comes into focus while it opens.
  const margin = screen.offsetLeft,
    [wide, tall] = [Math.max(W, a), Math.max(H, b)],
    foot = tall - screen.offsetHeight - margin;
  steps(screen, {
    clipPath: sizes.map(([x, y], i) => {
      const side = (wide - x) / 2,
        top = (tall - y) / 2,
        low = Math.max(0, top - (foot - margin) * (1 - k((i / fine) * whole)));
      return `inset(${top.toFixed(3)}px ${side.toFixed(3)}px ${low.toFixed(2)}px round 12px)`;
    }),
  });
  run(screen, {
    opacity: frames(GROWS_MS, (s) => (back ? 1 - smooth(span(s, 0.1, 0.4)) : smooth(span(s, 0.02, 0.22)))),
  });
  if (soft) {
    // It lies there already where there was time, so the screen has it.
    if (soft.veil.parentNode !== screen) screen.append(soft.veil);
    // It comes into focus with the pane, and stays soft for as long as the pane still cuts anything off: nobody reads half of a number.
    const sigma = (s: number): number => 20 * (back ? smooth(span(s, 0, 0.3)) : Math.sqrt(1 - k(s)));
    const opaque = seens(soft.layers, GROWS_MS, sigma);
    // The sharp one is drawn already. The page's own picture still has to be unpacked, which would stop the first moment of the way.
    soft.layers.forEach(({ it }, i) => run(it, { opacity: i || !back ? opaque[i]! : [0, 0] }));
  }
  run(bar, {
    opacity: frames(GROWS_MS, (s) => (back ? 1 - smooth(span(s, 0, 0.12)) : smooth(span(s, 0.26, 0.56)))),
    filter: frames(GROWS_MS, (s) => blurred(8 * (back ? smooth(span(s, 0, 0.12)) : 1 - smooth(span(s, 0.26, 0.6))))),
    translate: frames(GROWS_MS, (s) => `0 ${(-44 * (1 - k(s))).toFixed(2)}px`),
  });
  let over = false,
    draws = 0,
    now = 0,
    last: number | null = null;
  // All of it goes by one clock, picture by picture. Left to themselves the browser moves what lies on the pane by one and the pane's own size by another: on a
  // busy computer the words and the desk ran ahead then, half out of a pane that hadn't begun. A picture that comes late makes the way longer, never jerky.
  for (const one of runs) one.pause();
  const draw = (at: number): void => {
    if (over) return;
    now += last === null ? 0 : cut(at - last, 0, LATE_MS);
    last = at;
    if (now >= GROWS_MS) return runs.forEach((one) => one.finish());
    for (const one of runs) one.currentTime = now;
    draws = requestAnimationFrame(draw);
  };
  draw(performance.now());
  const rest = (): void => {
    if (over) return;
    over = true;
    cancelAnimationFrame(draws);
    soft?.veil.remove();
    for (const one of runs) one.cancel();
  };
  return {
    rests: Promise.allSettled(runs.map((one) => one.finished)).then(rest),
    finish: () => runs.forEach((one) => one.finish()),
    off: rest,
  };
}
