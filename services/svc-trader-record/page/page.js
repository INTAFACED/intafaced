import { makeCheck } from './check.js';
import { Feedback, h, put, LOGO, Mark } from './kit.js';
import { reading } from './reading.js';
import { render } from './record.js';
import { GONE } from './remove.js';
import { api } from './service.js';
import { answered, copy, EXAMPLE, example, here, mine, pace, Press, root, say } from './shared.js';
import { start } from './start.js';

/** The frame around every room, and the way from one to the other. */
let check = null;
/** Whether a file is genuine: one room, however often somebody comes back to it. */
export const checkRoom = () => (check ??= makeCheck());
export const title = (t) => {
  document.title = `${t} · INTAFACED`;
};
const topLine = h('div.pane.linkline', { 'data-pane': '' }),
  dockLine = h('div.d-line'),
  rail = h('nav.rail.pane', { 'data-pane': '', 'aria-label': 'Rooms' }),
  dockNav = h('nav', { 'aria-label': 'Rooms' }),
  other = h('span.other'),
  body = h('div', { style: 'display:contents' }),
  off = h('span.live.off', { hidden: true }, h('i'), 'Can’t be reached');
const Room = (id, icon, word) =>
  h('button.room', { type: 'button', 'data-room': id, onclick: () => go(id) }, Mark(icon).firstChild, h('small', null, word));
const ROOMS = [
  ['record', 'sheet', 'Record'],
  ['check', 'seal', 'Genuine?'],
];
rail.append(...ROOMS.map((r) => Room(...r)));
dockNav.append(...ROOMS.map((r) => Room(...r)));
export const reached = (yes) => {
  off.hidden = yes;
};
export function lines(record) {
  for (const box of [topLine, dockLine])
    put(
      box,
      record ? Mark('sheet') : Mark('link'),
      h('span.addr', null, record ? record.address : [location.host, here.room === 'check' ? h('i', null, '/#check') : null]),
      record
        ? [
            Press('Copy the link', () =>
              copy(
                `${location.origin}/#${record.id}`,
                record.id === EXAMPLE
                  ? 'The link to the example is copied.'
                  : record.deletedBy === 'link'
                    ? 'The link is copied. Whoever has it can open this record and delete it.'
                    : 'The link is copied. Whoever has it can read this record, but not delete it.',
              ),
            ),
            box === topLine ? Press('Another address', () => go('record')) : null,
          ]
        : Press('Copy', () => copy(`${location.origin}/${here.room === 'check' ? '#check' : ''}`, 'The address is copied.')),
    );
  put(
    other,
    here.room === 'check'
      ? Press([Mark('sheet'), 'Make a record'], () => go('record'))
      : Press([Mark('seal'), 'Is a file genuine?'], () => go('check')),
  );
}
export function show(el) {
  put(body, el);
  root.scrollTop = 0;
  for (const b of document.querySelectorAll('[data-room]')) {
    if (b.dataset.room === here.room) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  window.__panes?.();
}
export function go(to) {
  here.turn++;
  here.room = to;
  history.pushState(null, '', to === 'check' ? '#check' : location.pathname + location.search);
  route(true);
}
export async function open(id, known) {
  const t = ++here.turn;
  here.room = 'record';
  if (location.hash !== `#${id}`) history.pushState(null, '', `#${id}`);
  try {
    const r = known ?? (id === EXAMPLE ? { ...(await example()).record, id } : await api('GET', `/v1/records/${id}`));
    if (t !== here.turn) return;
    reached(true);
    if (id !== EXAMPLE) mine.note(r);
    if (r.state !== 'reading') answered(id);
    await (r.state === 'reading' ? reading(r) : render(r));
  } catch (e) {
    if (t !== here.turn) return;
    reached(!(e instanceof TypeError));
    if (e.code === GONE) mine.drop(id);
    start({ words: say(e) });
  }
}
function route(inside_) {
  const hash = location.hash.slice(1).split('?')[0];
  if (hash === 'check') {
    if (!inside_) here.turn++;
    here.room = 'check';
    title('Is a file genuine?');
    lines(null);
    return show(checkRoom().el);
  }
  // The maker's own link for another device: the key stays there, and leaves the address line at once. One that this browser has already is never
  // replaced by what somebody else put into a link.
  const own = /^([0-9a-f-]{36})\.([\w-]{20,})$/.exec(hash);
  if (own) {
    mine.take(own[1], own[2]);
    history.replaceState(null, '', `#${own[1]}`);
    return open(own[1]);
  }
  if (hash === EXAMPLE || /^[0-9a-f-]{36}$/.test(hash)) return open(hash);
  if (!inside_) here.turn++;
  here.room = 'record';
  start().catch(() => reached(false));
}
root.append(
  h('div.bar', null, h('span.brand', null, LOGO()), topLine, Feedback(), h('div.who', null, off, other)),
  rail,
  body,
  h('div.dock', null, dockLine, dockNav),
);
addEventListener('popstate', () => route());
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelector('.sheet-over')?.remove();
});

try {
  Object.assign(pace, await api('GET', '/v1/pace'));
} catch {
  /* the page stands without it */
}
route();
setTimeout(() => root.classList.add('stands'), 700);
