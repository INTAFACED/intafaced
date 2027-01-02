/** Small pieces: elements, money, marks, and drawings. Money is text and whole numbers all the way; only the drawing uses floats. */
import { COINS, LOGO_PATH } from 'made:look';
import { cash, many, parts } from './money.js';

export { cash, many };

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
/** To the last decimal: dollars and cents as always, and every further digit beside them, quietly. */
export function exact(v) {
  const { minus, dollars, cents, rest } = parts(v);
  return [`${minus}$${dollars}.${cents}`, rest ? h('span.tail', null, rest) : null];
}
/** The large figure: its cents step back, and what comes after them more. */
export function figure(v) {
  const { dollars, cents, rest } = parts(v);
  return [
    `$${dollars}`,
    h('i', null, `.${cents}`),
    rest ? h('span.tail', { style: 'font-size:.56em;letter-spacing:0;margin-left:1px' }, rest) : null,
  ];
}
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const utc = (ms) => new Date(ms).toISOString();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (at) => {
  const t = typeof at === 'number' ? utc(at) : at;
  return `${Number(t.slice(8, 10))} ${MON[Number(t.slice(5, 7)) - 1]}`;
};

// ---------- marks: the app's line, 1.35 thick, round
const PATHS = {
  link: 'M6.700 9.300a2.600 2.600 0 0 0 3.700 0l2.400-2.400a2.600 2.600 0 0 0-3.700-3.700l-.9.9M9.300 6.700a2.600 2.600 0 0 0-3.700 0L3.200 9.100a2.600 2.600 0 0 0 3.700 3.700l.9-.9',
  wallet: 'M2.300 4.800h11.400v8.400H2.300zM2.300 4.800 10.700 2.300v2.500M10.700 9h.2',
  sheet: 'M3.800 1.800h5.400l3.300 3.300v9.100H3.800zM9 2v3.300h3.300M6 8.300h4.300M6 11h4.300',
  seal: 'M8 1.700 13.200 3.600v4.100c0 3-2.100 5.300-5.200 6.600-3.100-1.300-5.200-3.600-5.200-6.600V3.600zM5.600 7.900l1.800 1.800 3.100-3.500',
  find: 'M7.200 12a4.800 4.800 0 1 0 0-9.600 4.800 4.800 0 0 0 0 9.600ZM10.800 10.800 14 14',
  save: 'M8 2.300v7.600M4.900 7.100 8 10.200l3.100-3.100M2.800 13.300h10.400',
  warn: 'M8 2.300 14.300 13.300H1.700zM8 6.500v3.200M8 11.500v.1',
  shut: 'M4 4l8 8M12 4l-8 8',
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
