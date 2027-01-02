/** Small pieces: elements, money, marks, and drawings. Money is text and whole numbers all the way; only the drawing uses floats. */
import { D, ONE } from './service.js';
import { COINS, LOGO_PATH } from 'made:look';

export function h(sel, props, ...kids) {
  const [, tag = 'div', id, cls] = /^([a-z0-9]*)(?:#([\w-]+))?((?:\.[\w-]+)*)$/i.exec(sel),
    el = document.createElement(tag || 'div');
  if (id) el.id = id;
  if (cls) el.className = cls.slice(1).replaceAll('.', ' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    // The page allows no style that stands in the markup, only what its own code sets.
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
export function s(tag, props, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props ?? {}))
    if (v !== null && v !== undefined) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v);
    }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
export const put = (el, ...kids) => {
  el.replaceChildren(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
};

// ---------- money and time
export const commas = (t) => t.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const big = (v) => (typeof v === 'bigint' ? v : D.of(v));
/** Always down: what comes in is cut and never rounded up, and a loss is never made smaller. */
export function cash(v, places = 2, sign = '') {
  const x = big(v),
    unit = 10n ** BigInt(18 - places),
    r = x < 0n ? (-x + unit - 1n) / unit : x / unit,
    whole = r / 10n ** BigInt(places),
    rest = places ? `.${String(r % 10n ** BigInt(places)).padStart(places, '0')}` : '';
  return `${x < 0n ? '−' : x > 0n ? sign : ''}$${commas(String(whole))}${rest}`;
}
/** What somebody pays: up, so it is never made smaller. */
export const cost = (v, places = 2) => {
  const unit = 10n ** BigInt(18 - places);
  return cash(((big(v) + unit - 1n) / unit) * unit, places);
};
/** What the service calls about: whole dollars, and under one it says only that. */
export const rough = (v) => {
  const x = v ? D.of(v) : 0n;
  return x >= ONE ? cash(x, 0) : x > 0n ? 'under $1' : '–';
};
/** Only for the eye: as many digits as are asked for at least. */
const zeros = (t, least) => t + '0'.repeat(Math.max(0, least - t.length));
/** To the last decimal: dollars and cents as always, and every further digit beside them, quietly. */
export function exact(v, least = 2) {
  const x = big(v),
    [w, t = ''] = D.say(x < 0n ? -x : x).split('.'),
    tail = zeros(t, Math.max(2, least));
  return [`${x < 0n ? '−' : ''}$${commas(w)}.${tail.slice(0, 2)}`, tail.length > 2 ? h('span.tail', null, tail.slice(2)) : null];
}
/** The same as plain text: $0.10, and $0.175. */
export const dollars = (v) => {
  const [w, t = ''] = D.say(big(v)).split('.');
  return `$${commas(w)}.${zeros(t, 2)}`;
};
/** The large figure: its cents step back, and what comes after them more. */
export function figure(v) {
  const [w, t = ''] = D.say(big(v)).split('.'),
    tail = zeros(t, 2);
  return [
    `$${commas(w)}`,
    h('i', null, `.${tail.slice(0, 2)}`),
    tail.length > 2 ? h('span.tail', { style: 'font-size:.56em;letter-spacing:0;margin-left:1px' }, tail.slice(2)) : null,
  ];
}
export const many = (t) => {
  const [w, r] = String(t).split('.');
  return commas(w) + (r ? `.${r}` : '');
};
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const utc = (ms) => new Date(ms).toISOString();
const two = (n) => String(n).padStart(2, '0');
/** A moment on the reader's own clock. */
export const clock = (at, sec = false) => {
  const t = new Date(at);
  return `${two(t.getHours())}:${two(t.getMinutes())}${sec ? `:${two(t.getSeconds())}` : ''}`;
};
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A counted day, like 2026-12-26, is itself. A moment is on the day that the reader has then. */
export const day = (at) => {
  if (typeof at === 'string' && at.length === 10) return `${Number(at.slice(8))} ${MON[Number(at.slice(5, 7)) - 1]}`;
  const t = new Date(at);
  return `${t.getDate()} ${MON[t.getMonth()]}`;
};
/** A moment that is still to come: its time, and that it's tomorrow. */
export const soon = (at, from) => `${clock(at)}${day(at) === day(from) ? '' : ' tomorrow'}`;
export const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

// ---------- marks: the app's line, 1.35 thick, round
const PATHS = {
  beside: 'M2.5 12.500h3.200v-6H2.500zM10.300 12.500h3.200v-9h-3.200zM1.500 14.500h13',
  group:
    'M6 7.600a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600ZM1.800 13c.2-2.300 1.900-3.600 4.200-3.600s4 1.300 4.200 3.600M10.600 3.300a2.300 2.300 0 0 1 0 4.100M12 9.800c1.300.5 2.100 1.600 2.300 3.200',
  phone: 'M4.800 1.800h6.400v12.400H4.800zM7.200 12.200h1.600',
  link: 'M6.700 9.300a2.600 2.600 0 0 0 3.700 0l2.400-2.400a2.600 2.600 0 0 0-3.700-3.700l-.9.9M9.300 6.700a2.600 2.600 0 0 0-3.700 0L3.200 9.100a2.600 2.600 0 0 0 3.700 3.700l.9-.9',
  yes: 'M3.500 8.300 6.700 11.500 12.700 4.900',
  nope: 'M4 8h8',
  chart: 'M2 11.500 6 7.200l2.700 2.500L14 4M10.700 4H14v3.300',
  wallet: 'M2.300 4.800h11.400v8.400H2.300zM2.300 4.800 10.700 2.300v2.500M10.700 9h.2',
  eye: 'M1.700 8S4 3.700 8 3.700 14.300 8 14.300 8 12 12.300 8 12.300 1.700 8 1.700 8ZM8 9.800a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600Z',
  tap: 'M6.300 8.500V3.700a1.200 1.200 0 0 1 2.400 0v3.800l3.300.7c.8.2 1.200.9 1.100 1.600l-.5 3.900H7.300L4.200 9.900c-.6-.8.5-1.900 1.300-1.300Z',
  sum: 'M3 5h10M3 8.200h10M3 11.400h6',
  shut: 'M4 4l8 8M12 4l-8 8',
  go: 'M6 3.500 10.500 8 6 12.500',
  back: 'M10 3.500 5.500 8 10 12.500',
  out: 'M5.500 10.500 11.500 4.500M6.500 4.500h5v5',
};
export const Mark = (of, cls = '') =>
  h(`i.face${cls}`, null, s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: PATHS[of] })));
export const Coin = (c, size = 17) => {
  const el = h('i.face.coin-is', { 'aria-hidden': 'true', style: `width:${size + 1}px;height:${size + 1}px` });
  if (COINS[c]) {
    const img = h('img', { src: COINS[c], alt: '' });
    img.style.cssText = `width:${size}px;height:${size}px;border-radius:50%`;
    el.append(img);
  } else el.textContent = c.slice(0, 1);
  return el;
};
export const LOGO = () => s('svg', { viewBox: '0 0 1000 1000', 'aria-hidden': 'true' }, s('path', { fill: 'currentColor', d: LOGO_PATH }));
/** The place of the beta's Feedback button, as the app has it (`next/base/feedback.tsx`). Where the page around it doesn't say that somebody takes feedback, there is none. */
export const Feedback = () =>
  document.documentElement.dataset.feedback === undefined
    ? null
    : h(
        'button.feedback',
        { type: 'button', 'data-tell': '' },
        'Feedback',
        h('i.reach', { style: 'position:absolute' }),
        h('i', { 'data-news': '', style: 'position:absolute' }),
      );

/** One of a few; the plate slides to what is chosen. */
export function Lens(of, on, set, label) {
  const plate = h('i.still'),
    box = h('div.lens', { role: 'tablist', 'aria-label': label }, plate);
  const lay = () => {
    const b = box.querySelector('[aria-selected=true]');
    if (b?.offsetWidth)
      Object.assign(plate.style, {
        transform: `translate(${b.offsetLeft}px,${b.offsetTop}px)`,
        width: `${b.offsetWidth}px`,
        height: `${b.offsetHeight}px`,
      });
  };
  const choose = (v, tell = true) => {
    for (const b of box.querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.v === String(v)));
    if (box.dataset.sides) box.dataset.on = v === 'buy' ? 'long' : 'short';
    lay();
    requestAnimationFrame(() => plate.classList.remove('still'));
    if (tell) set(v);
  };
  for (const [v, words] of of)
    box.append(
      h('button', { type: 'button', role: 'tab', 'data-v': String(v), 'aria-selected': 'false', onclick: () => choose(v) }, words),
    );
  box.choose = (v) => choose(v, false);
  box.words = (of_) => {
    for (const b of box.querySelectorAll('button'))
      if (of_[b.dataset.v] && b.textContent !== of_[b.dataset.v]) b.textContent = of_[b.dataset.v];
    lay();
  };
  const size = new ResizeObserver(lay);
  size.observe(box);
  for (const b of box.querySelectorAll('button')) size.observe(b); // the words may change after it is drawn
  choose(on, false);
  return box;
}

// ---------- drawings
/** Draws again whenever its place changes size. */
export function draws(box, draw) {
  const svg = s('svg', { role: 'img' });
  box.append(svg);
  const again = () => {
    const w = box.clientWidth,
      y = box.clientHeight;
    if (w > 20 && y > 20) {
      svg.setAttribute('viewBox', `0 0 ${w} ${y}`);
      put(svg, draw(w, y, svg));
    }
  };
  new ResizeObserver(again).observe(box);
  return again;
}
export const T = (x, y, words, props = {}) => s('text', { x, y, ...props }, words);
export const W = { line: 'rgba(var(--t1),.95)', dim: 'rgba(var(--t3),.13)', hair: 'rgba(var(--t3),.085)', soft: 'rgba(var(--t3),.4)' };
let n = 0;
export const fade = (color, top = 0.2, end = 0) => {
  const id = `f${++n}`;
  return [
    id,
    s(
      'linearGradient',
      { id, x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { offset: 0, 'stop-color': color, 'stop-opacity': top }),
      s('stop', { offset: 1, 'stop-color': color, 'stop-opacity': end }),
    ),
  ];
};
export const Dot = (x, y, props = {}) =>
  s('g', props, s('circle', { cx: x, cy: y, r: 8, fill: 'rgba(var(--t2),.2)' }), s('circle', { cx: x, cy: y, r: 4.5, fill: '#fff' }));

export const nice = (max) => {
  if (max < 0.02) return [0];
  const raw = max / 3.4,
    p = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw),
    list = [];
  for (let v = 0; v < max * 0.98; v += step) list.push(Number(v.toFixed(6)));
  return list;
};

/** Candles as the app draws them, with the lines of a trade and their prices at the right. */
export function candles({ list, price, lines, small = false }) {
  return (w, y) => {
    const R = small ? 62 : 78,
      foot = small ? 0 : 4,
      all = [...list.flatMap((c) => [c.h, c.l]), ...lines.map((l) => l.v), price],
      hi = Math.max(...all),
      lo = Math.min(...all),
      pad = (hi - lo) * 0.05,
      V = small ? 8 : 26;
    const Y = (v) => 8 + (y - foot - V - 8) * (1 - (v - lo + pad) / (hi - lo + 2 * pad)),
      step = (w - R) / list.length,
      top = Math.max(...list.map((c) => c.v));
    const body = list.map((c, i) => {
      const x = step * (i + 0.5),
        up = c.c >= c.o,
        color = `rgb(var(--${up ? 'u' : 'd'}))`,
        a = Y(Math.max(c.o, c.c)),
        b = Y(Math.min(c.o, c.c)),
        k = Math.max(1.2, step * 0.6);
      return [
        s('line', { x1: x, x2: x, y1: Y(c.h), y2: Y(c.l), stroke: color, 'stroke-width': 1 }),
        s('rect', { x: x - k / 2, y: a, width: k, height: Math.max(1, b - a), fill: color }),
        s('rect', {
          x: x - k / 2,
          y: y - foot - (V - 6) * (c.v / top),
          width: k,
          height: (V - 6) * (c.v / top),
          fill: color,
          opacity: small ? 0 : 0.2,
        }),
      ];
    });
    const tags = [...(small ? lines.filter((l) => l.kind !== 'entry') : lines), { v: price, word: '', kind: 'now' }]
      .map((l) => ({ ...l, y: Y(l.v), at: Y(l.v) }))
      .sort((a, b) => a.at - b.at);
    for (let i = 1; i < tags.length; i++) tags[i].at = Math.max(tags[i].at, tags[i - 1].at + 21);
    const over = tags.at(-1).at - (y - 14);
    if (over > 0)
      for (let i = tags.length - 1, m = y - 14; i >= 0; i--) {
        tags[i].at = Math.min(tags[i].at, m);
        m = tags[i].at - 21;
      }
    const ink = { target: 'rgb(var(--u))', stop: 'rgb(var(--d))', entry: 'rgba(var(--t1),.9)', now: 'rgba(var(--t2),.5)' };
    return [
      body,
      tags.map((t) => [
        s('line', {
          x1: 0,
          x2: w - R + 2,
          y1: t.y,
          y2: t.y,
          stroke: ink[t.kind],
          'stroke-width': 1,
          'stroke-dasharray': t.kind === 'entry' ? null : t.kind === 'now' ? '1 4' : '5 4',
          opacity: t.kind === 'entry' ? 0.6 : 0.8,
        }),
        s('path', { d: `M${w - R + 2} ${t.y}L${w - R + 11} ${t.at}`, stroke: ink[t.kind], fill: 'none', opacity: 0.6 }),
        s('rect', {
          x: w - R + 11,
          y: t.at - 9.5,
          width: R - 11,
          height: 19,
          rx: 3.5,
          fill:
            t.kind === 'now'
              ? 'rgba(var(--t1),.95)'
              : t.kind === 'entry'
                ? 'rgba(var(--t3),.2)'
                : `rgba(var(--${t.kind === 'stop' ? 'd' : 'u'}),.2)`,
        }),
        T(w - 7, t.at + 4, small && t.word ? t.word.split(' ')[0] : many(t.v.toFixed(t.places ?? (t.v > 1000 ? 0 : 3))), {
          'text-anchor': 'end',
          style: `fill:${t.kind === 'now' ? '#0b0d0c' : t.kind === 'entry' ? 'var(--w1)' : ink[t.kind]};font-weight:600`,
        }),
        t.word && !small
          ? [
              s('rect', { x: 4, y: t.y - 9, width: t.word.length * 6.4 + 10, height: 18, rx: 3, fill: 'rgba(var(--g1),.88)' }),
              T(9, t.y + 4, t.word, { style: `fill:${ink[t.kind]};font-weight:560` }),
            ]
          : null,
      ]),
    ];
  };
}
