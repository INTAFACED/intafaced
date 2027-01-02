/** Small pieces: elements, amounts and marks. */
import { LOGO_PATH } from 'made:look';
import { D } from './money.js';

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
function s(tag, props, ...kids) {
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

// ---------- amounts and addresses
export const commas = (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** To the last decimal, never rounded: [whole and two decimals, every further one]. */
export function digits(amount) {
  const [whole, part = ''] = D.say(D.of(amount)).split('.'),
    all = part + '0'.repeat(Math.max(0, 2 - part.length));
  return [`${commas(whole)}.${all.slice(0, 2)}`, all.slice(2)];
}
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// ---------- marks: the app's line, 1.35 thick, round
const PATHS = {
  sum: 'M3 5h10M3 8.200h10M3 11.400h6',
  sheet: 'M3.800 1.800h5.400l3.300 3.300v9.100H3.800zM9 2v3.300h3.300M6 8.300h4.300M6 11h4.300',
  seal: 'M8 1.700 13.200 3.600v4.100c0 3-2.100 5.300-5.200 6.600-3.100-1.300-5.200-3.600-5.200-6.600V3.600zM5.600 7.900l1.800 1.800 3.100-3.500',
  wallet: 'M2.300 4.800h11.400v8.400H2.300zM2.300 4.800 10.700 2.300v2.500M10.700 9h.2',
  link: 'M6.700 9.300a2.600 2.600 0 0 0 3.700 0l2.400-2.400a2.600 2.600 0 0 0-3.700-3.700l-.9.9M9.300 6.700a2.600 2.600 0 0 0-3.700 0L3.200 9.100a2.600 2.600 0 0 0 3.700 3.700l.9-.9',
  find: 'M7.200 12a4.800 4.800 0 1 0 0-9.600 4.800 4.800 0 0 0 0 9.600ZM10.800 10.800 14 14',
  out: 'M5.500 10.500 11.500 4.500M6.500 4.500h5v5',
  back: 'M10 3.500 5.500 8 10 12.500',
  shut: 'M4 4l8 8M12 4l-8 8',
  yes: 'M3.500 8.300 6.700 11.500 12.700 4.900',
  eye: 'M1.700 8S4 3.700 8 3.700 14.300 8 14.300 8 12 12.300 8 12.300 1.700 8 1.700 8ZM8 9.800a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600Z',
  save: 'M8 2.300v7.600M4.900 7.100 8 10.200l3.100-3.100M2.800 13.300h10.400',
  go: 'M6 3.500 10.500 8 6 12.500',
};
export const Mark = (of, cls = '') =>
  h(`i.face${cls}`, null, s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: PATHS[of] })));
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
