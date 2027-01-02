/** The frame: the bar, the rooms and the way between them. */
import { makeBeside } from './beside.js';
import { makeDoor } from './door.js';
import { makeGroup } from './group.js';
import { Feedback, LOGO, Mark, clock, h, put, short } from './kit.js';
import { makeMember } from './member.js';
import { onOver, person, signOut, store } from './person.js';
import { api, inApp, isPractice, isShut, linkTo, now, settings } from './service.js';
import { HOST, Press, back, closeSheet, copy, linkFor, state, toast } from './shared.js';

export const root = document.getElementById('app'),
  ROOMS = [
    ['beside', 'beside', 'Compare'],
    ['group', 'group', 'Group'],
  ];
const topLine = h('div.pane.linkline', { 'data-pane': '' }),
  dockLine = h('div.d-line'),
  meIs = h('span.me'),
  rail = h('nav.rail.pane', { 'data-pane': '', 'aria-label': 'Rooms' }),
  dockNav = h('nav', { 'aria-label': 'Rooms' });
const Room = (id, icon, word, press = () => go(id)) =>
  h('button.room', { type: 'button', 'data-room': id, onclick: press }, Mark(icon).firstChild, h('small', null, word));
rail.append(...ROOMS.map((r) => Room(...r)));
dockNav.append(
  ...ROOMS.map((r) => Room(...r)),
  Room('member', 'phone', 'Member', () => across()),
);
const tile = h('button.tile', { type: 'button', onclick: () => across() });
const door = h('button.press.quiet.phone-only', { type: 'button', onclick: () => go('group') }, 'Leader’s side');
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
          ? inApp()
            ? linkFor(desk).replace(/^https?:\/\//, '')
            : [h('i', null, `${HOST}/`), `#invite=${desk.inviteCode}`]
          : member
            ? [HOST, h('i', null, small ? '' : '  Your wallet shows this name when it asks')]
            : [h('i', null, `${HOST}/`), h('i', null, 'your link stands here')],
      ),
      has
        ? Press('Copy', () => copy(linkFor(desk), 'Your link is copied.'), '.press.quiet')
        : member
          ? null
          : Press('Make your link', toTheName, '.press.quiet'),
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
                  forget();
                  go('beside');
                },
              },
              'Sign out',
            ),
          ]
        : h('button.text', { type: 'button', onclick: () => go('group') }, store.get('wallet.leader') ? 'Your group' : 'Sign in'),
  );
}
const rooms = {};
/** Where a leader begins. */
export async function toTheName() {
  await go('beside');
  rooms.beside.name.scrollIntoView({ block: 'center', behavior: 'smooth' });
  rooms.beside.name.focus({ preventScroll: true });
}
/**
 * Whether somebody leads a group here, and which one is opened: the one whose member they were just looking at, or the one that was open
 * last. A wallet of this browser is signed in with by itself, so the way to the leader's side and back is one press, also tomorrow.
 */
async function leads() {
  if (!(await back('leader'))) return false;
  const { desks } = await api('GET', '/v1/me'),
    has = (id) => desks.some((d) => d.id === id),
    slot = `desk.${person.wallet.address}`;
  state.desks = desks;
  state.desk = [state.group, state.desk, store.get(slot)].find(has) ?? desks.at(-1)?.id ?? null;
  if (state.desk !== null) store.set(slot, state.desk);
  return state.desk !== null;
}
/** From a group's leader to its member, and back. */
async function across() {
  if (state.room === 'member') return go('group');
  // Whoever leads a group here looks at that one. Without one it's the invitation that was opened, or the group they are in.
  if (state.room !== 'group') await leads().catch(() => false);
  const desk = state.desks?.find((d) => d.id === state.desk);
  return go('member', desk && person.wallet ? { code: desk.inviteCode } : undefined);
}
let turns = 0,
  /** What stands in the address, as this page wrote it last. */
  written = location.hash,
  started = false;
/** `isBack`: the address came first, by Back or by hand, and the room follows. Else every room is a step, so Back leads to the one before. */
export async function go(want, opt, isBack = false) {
  // A member's side is in the app. Back leads here again.
  if (want === 'member' && inApp()) return void location.assign(linkTo(opt?.code ?? state.invite));
  const turn = ++turns;
  rooms[state.room]?.leave?.();
  let room = want;
  // A leader's group is behind their wallet.
  if (want === 'group') {
    // Another one of their groups was chosen in the leader's own rooms, so the member's group has no say.
    if (state.room !== 'member') state.group = null;
    const is = await leads().catch((e) => ((opt = { trouble: e.message }), false));
    if (turn !== turns) return;
    if (!is) room = 'door';
  }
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
  const was = written;
  written =
    room === 'member' && state.invite
      ? `#invite=${encodeURIComponent(state.invite)}${state.post ? `&post=${state.post}` : ''}`
      : `#${room === 'door' ? 'group' : room}`;
  if (written !== was) history[isBack || !started ? 'replaceState' : 'pushState'](history.state, '', written);
  started = true;
  root.scrollTop = 0;
  if (room !== 'group' && room !== 'member') lines(null);
  watchPanes();
  thumbs();
  await ready.catch(() => {});
  watchPanes();
  thumbs();
}
const live = () => (isPractice() ? 'Not real money' : 'Live'),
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
root.append(
  h('div.bar', null, h('span.brand', null, LOGO()), topLine, Feedback(), h('div.who', null, liveIs, meIs)),
  rail,
  tile,
  body,
  dock,
);
/** Whether the service answers. What was known stays, with the moment it is from. */
let knownAt = now();
export const reach = (yes) => {
  if (yes) knownAt = now();
  if (liveIs.classList.contains('off') === !yes) return;
  liveIs.classList.toggle('off', !yes);
  put(liveIs, h('i'), yes ? live() : isShut() ? 'Load the page again to sign in' : `Can’t be reached, as of ${clock(knownAt)}`);
};
export const watchPanes = () => window.__panes?.();

/** Whoever was signed in no longer is: nothing of the group stays on the screen, unless their wallet here signs in again by itself. */
const forget = () => {
  state.desk = null;
  state.desks = null;
  rooms.group?.leave?.();
  rooms.group?.el.remove();
  delete rooms.group;
};
onOver(() => {
  forget();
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
/** The address changed under the page: by Back, or because somebody opened another invitation in it. */
const moved = () => {
  if (location.hash === written) return;
  written = location.hash;
  go(opened(), undefined, true);
};
addEventListener('hashchange', moved);
/**
 * Before this page there is only the door to the beta, and that one is used up: whoever goes back to it reads that their session is gone. So
 * the first press lays one step of its own below everything, and the last Back says so before it leads out.
 */
addEventListener(
  'click',
  () => {
    if (!history.state?.inside) history.pushState({ inside: true }, '', location.href);
  },
  { capture: true },
);
addEventListener('popstate', () => {
  // An open question is what Back closes first, and the room behind it stays.
  if (closeSheet()) history.pushState({ inside: true }, '', written || location.pathname);
  else if (location.hash === written && !history.state?.inside) toast('Go back once more to leave this page.');
  else moved();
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
