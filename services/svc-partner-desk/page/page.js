/** The frame: the bar, the rooms and the way between them. */
import { makeBeside } from './beside.js';
import { makeDoor } from './door.js';
import { makeGroup } from './group.js';
import { LOGO, Mark, clock, h, put, short } from './kit.js';
import { makeMember } from './member.js';
import { person, signOut } from './person.js';
import { isPractice, now, onEnd, settings } from './service.js';
import { HOST, Press, copy, linkFor, state } from './shared.js';

export const root = document.getElementById('app'),
  ROOMS = [
    ['beside', 'beside', 'Beside'],
    ['group', 'group', 'Group'],
  ];
const topLine = h('div.pane.linkline', { 'data-pane': '' }),
  dockLine = h('div.d-line'),
  meIs = h('span.me'),
  rail = h('nav.rail.pane', { 'data-pane': '', 'aria-label': 'Rooms' }),
  dockNav = h('nav', { 'aria-label': 'Rooms' });
const Room = (id, icon, word) =>
  h('button.room', { type: 'button', 'data-room': id, onclick: () => go(id) }, Mark(icon).firstChild, h('small', null, word));
rail.append(...ROOMS.map((r) => Room(...r)));
dockNav.append(...ROOMS.map((r) => Room(...r)), Room('member', 'phone', 'Member'));
const tile = h('button.tile', { type: 'button', onclick: () => go(state.room === 'member' ? (state.from ?? 'group') : 'member') });
const door = h('button.press.quiet.phone-only', { type: 'button', onclick: () => go(state.from ?? 'group') }, 'Leader’s side');
/** Under the thumb a member has one thing: the press that counts now. It presses the one in the pane, so there is only one of it. */
const thumb = h('button.main-do', {
  type: 'button',
  onclick: () => {
    const b = document.querySelector('.member:not([hidden]) .steps .main-do');
    b?.click();
    if (b && !document.querySelector('.sheet-over')) b.closest('.pane').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },
});
const thumbs = () => {
  const b = state.room === 'member' && document.querySelector('.member .steps .main-do');
  dock.classList.toggle('one', state.room === 'member');
  dock.hidden = state.room === 'member' && !b;
  if (b) {
    put(thumb, b.textContent);
    thumb.disabled = b.disabled;
  }
};
export function lines(desk) {
  const has = state.room === 'group' && desk,
    member = state.room === 'member';
  for (const [box, small] of [
    [topLine, false],
    [dockLine, true],
  ])
    put(
      box,
      Mark('link'),
      h(
        'span.addr',
        null,
        has
          ? [h('i', null, `${HOST}/`), `#invite=${desk.inviteCode}`]
          : member
            ? [HOST, h('i', null, small ? '' : '  Your wallet shows this name when it asks')]
            : [h('i', null, `${HOST}/`), h('i', null, 'your link stands here')],
      ),
      has
        ? Press('Copy', () => copy(linkFor(desk), 'Your link is copied.'), '.press.quiet')
        : member
          ? null
          : Press(
              'Make your link',
              () => {
                rooms.beside.name.scrollIntoView({ block: 'center', behavior: 'smooth' });
                rooms.beside.name.focus({ preventScroll: true });
              },
              '.press.quiet',
            ),
    );
  put(
    meIs,
    member
      ? door
      : person.wallet
        ? [
            short(person.wallet.address),
            ' ',
            h(
              'button.text',
              {
                type: 'button',
                onclick: async () => {
                  await signOut();
                  go('beside');
                },
              },
              'Sign out',
            ),
          ]
        : h('button.text', { type: 'button', onclick: () => go('group') }, 'Sign in'),
  );
}
const rooms = {};
export async function go(want, opt) {
  // A leader's group is behind their wallet.
  const room = want === 'group' && !(person.wallet && state.desk) ? 'door' : want;
  rooms[state.room]?.leave?.();
  if (rooms[state.room] && !['member', 'door'].includes(state.room)) state.from = state.room;
  state.room = room;
  rail.hidden = room === 'member';
  put(
    tile,
    room === 'member' ? Mark('group') : h('span.mini', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')),
    room === 'member' ? 'Leader' : 'Member',
  );
  rooms[room] ??= { beside: makeBeside, group: makeGroup, member: makeMember, door: makeDoor }[room]();
  // The old room stays until the new one has its numbers, so nothing is seen half built. Once it was full, a slow answer holds it up for a
  // blink at most.
  const isNew = !rooms[room].el.isConnected;
  if (isNew) {
    rooms[room].el.hidden = true;
    body.append(rooms[room].el);
  }
  const ready = Promise.resolve(rooms[room].show?.(opt));
  ready.catch(() => {});
  await Promise.race([ready, new Promise((ok) => setTimeout(ok, isNew ? 8_000 : 160))]);
  if (state.room !== room) return;
  for (const [k, r] of Object.entries(rooms)) r.el.hidden = k !== room;
  for (const b of document.querySelectorAll('[data-room]'))
    if (b.dataset.room === (room === 'door' ? 'group' : room)) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  history.replaceState(
    null,
    '',
    room === 'member' && state.invite
      ? `#invite=${encodeURIComponent(state.invite)}${state.post ? `&post=${state.post}` : ''}`
      : `#${room === 'door' ? 'group' : room}`,
  );
  root.scrollTop = 0;
  if (room !== 'group' && room !== 'member') lines(null);
  watchPanes();
  thumbs();
  await ready.catch(() => {});
  watchPanes();
  thumbs();
}
const live = () => (isPractice() ? 'Live, not real money' : 'Live'),
  liveIs = h('span.live', null, h('i'), 'Live'),
  body = h('div', { style: 'display:contents' }),
  dock = h('div.dock', null, dockLine, thumb, dockNav);
new MutationObserver(thumbs).observe(body, {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['disabled'],
});
root.append(h('div.bar', null, h('span.brand', null, LOGO()), topLine, h('div.who', null, liveIs, meIs)), rail, tile, body, dock);
/** Whether the service answers. What was known stays, with the moment it is from. */
let knownAt = now();
export const reach = (yes) => {
  if (yes) knownAt = now();
  if (liveIs.classList.contains('off') === !yes) return;
  liveIs.classList.toggle('off', !yes);
  put(liveIs, h('i'), yes ? live() : `Can’t be reached, as of ${clock(knownAt)} UTC`);
};
export const watchPanes = () => window.__panes?.();

/** The session is over, whoever ended it: nothing of the group stays on the screen. */
onEnd(() => {
  state.desk = null;
  rooms.group?.el.remove();
  delete rooms.group;
  if (state.room === 'group') go('group');
});
/** Where the address leads: an invitation, or a room. */
function opened() {
  const asked = new URLSearchParams(location.hash.slice(1)),
    code = asked.get('invite'),
    post = asked.get('post');
  if (code) {
    state.invite = code;
    state.post = /^[A-Za-z0-9]{4}$/.test(post ?? '') ? post : null;
    return 'member';
  }
  const room = location.hash.slice(1);
  return ['beside', 'group', 'member'].includes(room) ? room : 'beside';
}
addEventListener('hashchange', () => {
  const code = state.invite,
    room = opened();
  if (room !== (state.room === 'door' ? 'group' : state.room) || state.invite !== code) go(room);
});
// What it runs on decides words in every room. Without an answer the rooms say themselves that nothing can be reached.
await settings().catch(() => null);
put(liveIs, h('i'), live());
if (isPractice()) liveIs.title = 'An exchange on our own computer plays Hyperliquid here.';
go(opened());
setInterval(() => {
  if (state.room === 'group' && !document.hidden) rooms.group.update();
}, 10_000);
setTimeout(() => root.classList.add('stands'), 700);
