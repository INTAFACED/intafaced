import { see, showApproval, viewed } from './approve.js';
import { SignIn, signOut } from './door.js';
import { asTheyStand, lastTimes, paidLists, showPayouts, Side } from './firm.js';
import { Feedback, h, LOGO, Mark, put } from './kit.js';
import { Making } from './new.js';
import { showReceipt } from './receipt.js';
import { api } from './service.js';
import { Server, Settings } from './settings.js';
import { call, copy, HOME, HOST, memory, Pane, Press, root, S, untoast } from './shared.js';

// ---------- the frame
export const title = (t) => {
  document.title = `${t} · INTAFACED`;
};
const topLine = h('div.pane.linkline', { 'data-pane': '' }),
  dockLine = h('div.d-line'),
  rail = h('nav.rail.pane', { 'data-pane': '', 'aria-label': 'Rooms' }),
  dockNav = h('nav', { 'aria-label': 'Rooms' }),
  other = h('span.other'),
  body = h('div', { style: 'display:contents' }),
  off = h('span.live.off', { hidden: true }, h('i'), 'Can’t be reached'),
  dock = h('div.dock', null, dockLine, dockNav);
const Room = (id, icon, word, to) =>
    h('button.room', { type: 'button', 'data-room': id, onclick: () => go(to) }, Mark(icon).firstChild, h('small', null, word)),
  ROOMS = [
    ['payouts', 'sum', 'Payouts', '#'],
    ['new', 'sheet', 'New', '#new'],
    ['settings', 'seal', 'Settings', '#settings'],
  ];
rail.append(...ROOMS.map((r) => Room(...r)));
dockNav.append(...ROOMS.map((r) => Room(...r)));
let room = 'payouts',
  /** What stands on the page, as text: it is drawn again only when that changes. */
  drawn = '',
  /** Goes up with every step to another page, so that an answer to an earlier one comes too late. */
  turn = 0,
  timer = 0;
export const redraw = () => (drawn = '');

/** Where a file goes that is dropped onto the page. */
let drop = null,
  depth = 0;
export const takesFiles = (use) => (drop = use);
addEventListener('dragenter', (e) => {
  if (drop && [...(e.dataTransfer?.types ?? [])].includes('Files')) {
    depth++;
    root.classList.add('dragging');
  }
});
addEventListener('dragleave', () => {
  if (depth && !--depth) root.classList.remove('dragging');
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  depth = 0;
  root.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (!f || !S.firm || asked()) return;
  if (!drop) go('#new');
  setTimeout(() => drop?.(f), 80);
});

function lines(kind, code) {
  const firm = kind === 'firm',
    path = kind === 'approve' ? `/approve/${code}` : kind === 'receipt' ? `/r/${code}` : '';
  root.classList.toggle('outside', !firm);
  dock.hidden = !firm;
  put(
    other,
    firm
      ? [h('b', null, S.firm.name), Press('Sign out', signOut)]
      : S.key && kind !== 'in'
        ? Press('Back to the desk', () => go(`#/${S.p?.id ?? viewed()?.payout.id ?? ''}`))
        : null,
  );
  for (const box of [topLine, dockLine])
    put(
      box,
      Mark(firm ? 'wallet' : 'link'),
      h('span.addr', null, firm ? [h('i', null, 'Pays from '), S.firm.wallet] : [HOST, h('i', null, path)]),
      firm
        ? Press('Copy', () => copy(S.firm.wallet, 'The address of the firm’s wallet is copied.'))
        : kind === 'in'
          ? null
          : Press('Copy', () =>
              copy(
                `${location.origin}${path}`,
                kind === 'approve'
                  ? 'The link is copied. Whoever has it can read the whole list.'
                  : 'The link is copied. Whoever has it can read this one payment.',
              ),
            ),
    );
}

let shownIs = '';
/** Draws a room again without losing where somebody has scrolled to, or the field they are in. `is`: the same one stays the same. */
export function show(el, is = '') {
  const same = is !== '' && is === shownIs,
    kept = same ? new Map([...body.querySelectorAll('[data-keep]')].map((e) => [e.dataset.keep, e.scrollTop])) : new Map(),
    y = same ? root.scrollTop : 0,
    was = same ? document.activeElement : null,
    label = body.contains(was) ? was.getAttribute('aria-label') : null,
    at = label && was.type !== 'checkbox' ? [was.selectionStart, was.selectionEnd] : null,
    said = same ? [...body.querySelectorAll('[data-said]')].filter((e) => e.firstChild) : [];
  put(body, el);
  // An answer that somebody is reading stays until the next press, whatever else has changed around it.
  for (const old of said) {
    const box = [...el.querySelectorAll('[data-said]')].find((e) => e.dataset.said === old.dataset.said && e.dataset.of === old.dataset.of);
    if (box && !box.firstChild) put(box, ...old.childNodes);
  }
  shownIs = is;
  for (const e of el.querySelectorAll('[data-keep]')) if (kept.has(e.dataset.keep)) e.scrollTop = kept.get(e.dataset.keep);
  root.scrollTop = y;
  if (label) {
    const again = [...body.querySelectorAll('input, textarea, button')].find((e) => e.getAttribute('aria-label') === label);
    again?.focus({ preventScroll: true });
    if (at?.[0] !== null && at?.[0] !== undefined) again?.setSelectionRange?.(...at);
  }
  // Whoever has no payout yet begins with the first one.
  const here = room === 'payouts' && S.firm && S.payouts.length === 0 ? 'new' : room;
  for (const b of document.querySelectorAll('[data-room]')) {
    if (b.dataset.room === here) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  window.__panes?.();
}
/** `#…` is a room of the desk, and `/approve/…` or `/r/…` the page that somebody else opens from their link. */
export function go(to) {
  // What the desk said would stand over the question that the approval page asks.
  if (to.startsWith('/')) untoast();
  history.pushState(null, '', to.startsWith('/') ? to : `/desk${to === '#' ? '' : to}`);
  return route();
}
const LINK = /^\/(approve|r)\/([\w-]+)$/,
  asked = () => LINK.exec(location.pathname);

async function link([, kind, code], t) {
  if (kind === 'r') {
    const r = await api('GET', `/v1/receipts/${code}`);
    if (t !== turn) return;
    slip = r;
    const is = JSON.stringify(r);
    if (is === drawn) return;
    drawn = is;
    lines('receipt', code);
    return showReceipt(r);
  }
  const fresh = await api('GET', `/v1/approvals/${code}`);
  if (t !== turn) return;
  see(code, fresh);
  const { payout: p } = fresh;
  // What it costs is only a guess until it is paid, and no reason to draw the page again.
  const is = JSON.stringify([
    p.state,
    p.version,
    p.approval,
    fresh.walletHolds,
    p.transaction,
    p.note,
    p.final,
    fresh.newer,
    p.lines.map((l) => l.lately),
  ]);
  if (is === drawn) return;
  drawn = is;
  lines('approve', code);
  return showApproval(code);
}
/** Which payout stands beside the list of them: the one that was chosen, and on a wide screen else the one that needs somebody. */
function wanted() {
  if (room !== 'payouts') return null;
  const id = /^#\/([0-9a-f-]{36})$/.exec(location.hash)?.[1];
  if (S.payouts.some((q) => q.id === id)) return id;
  if (!matchMedia('(min-width: 821px)').matches) return null;
  return (S.payouts.find((q) => ['awaiting_approval', 'approved', 'sending', 'seen'].includes(q.state)) ?? S.payouts[0])?.id ?? null;
}
let slip = null,
  stood = '',
  /** The payout and its state that `S.statement` was read for. */
  proven = '';
export async function load() {
  const t = turn,
    link_ = asked();
  S.config ??= await api('GET', '/v1/config');
  if (t !== turn) return;
  if (link_) return link(link_, t);
  if (!S.key) {
    if (drawn === 'in') return;
    drawn = 'in';
    lines('in');
    return SignIn();
  }
  let firm, payouts;
  try {
    [firm, { payouts }] = await Promise.all([call('GET', '/v1/firm'), call('GET', '/v1/payouts')]);
  } catch (e) {
    if (e.code === 'payout_desk.key_invalid') return t === turn ? signOut(true) : undefined;
    throw e;
  }
  if (t !== turn) return;
  Object.assign(S, { firm, payouts });
  memory.set(HOME, { name: firm.name, wallet: firm.wallet, isSafe: firm.walletKind === 'safe' });
  room = location.hash === '#new' ? 'new' : location.hash === '#settings' ? 'settings' : 'payouts';
  const id = wanted(),
    p = id ? await call('GET', `/v1/payouts/${id}`) : null;
  if (t !== turn) return;
  await paidLists();
  payouts = await asTheyStand(payouts, p);
  if (t !== turn) return;
  S.payouts = payouts;
  const plain = p && { ...p, networkCost: p.networkCost?.estimated ? null : p.networkCost },
    now = p?.state === 'paid' ? JSON.stringify(plain) : '';
  // Read from the network for this one answer, so only when something has changed, and again as long as nothing could be proven.
  if (now !== proven || (now !== '' && (S.statement?.check.matches ?? null) === null)) {
    const statement = now === '' ? null : await call('GET', `/v1/payouts/${id}/statement`).catch(() => null);
    if (t !== turn) return;
    S.statement = statement;
    proven = now;
  }
  S.before = p ? lastTimes(p) : null;
  const { key: _, ...own } = firm,
    is = JSON.stringify([room, own, payouts, plain, S.statement?.check]);
  if (is === drawn) return;
  drawn = is;
  lines('firm');
  S.p = p ?? (room === 'payouts' ? null : S.p);
  // What somebody writes, and a key that is shown once, stay as they are while only the payouts beside them change.
  const stands = JSON.stringify([room, { ...own, holds: null, aloneUsed: room === 'new' ? own.aloneUsed : null }]);
  if (room !== 'payouts' && shownIs === room && stands === stood) {
    const old = body.querySelector('.side'),
      side = Side(null);
    old.replaceWith(side);
    return window.__panes?.();
  }
  stood = stands;
  drop = null;
  if (room === 'new') {
    title('New payout');
    return show(Making(), 'new');
  }
  if (room === 'settings') {
    title('Settings');
    return show(h('main.desk.setting', null, Side(null), Settings(), Server()), 'settings');
  }
  showPayouts();
}

/** `isFirst`: somebody has just come here. Later on an answer that fails leaves the page as it is, and the next one may be good. */
const tell = (isFirst) => {
  const t = turn;
  return load().then(
    () => (off.hidden = true),
    (e) => {
      if (t !== turn) return;
      off.hidden = e.code !== 'offline';
      if (!isFirst && body.firstChild) return;
      drawn = '';
      const [, kind, code] = asked() ?? [];
      lines(kind === 'r' ? 'receipt' : kind ? 'approve' : 'in', code);
      show(
        h(
          'main.lost',
          null,
          Pane(
            '.hero',
            null,
            null,
            h(
              'div.empty',
              null,
              h('b', null, e.message),
              kind || !off.hidden ? Press('Try again', route) : Press('Open the desk', () => go('#')),
            ),
          ),
        ),
      );
    },
  );
};
/** Every second while a payment is on its way, else every three, and hardly ever once nothing can change any more. */
const pause = () => {
  const link_ = asked();
  if (link_) {
    const of = link_[1] === 'r' ? slip : viewed()?.payout;
    return of?.final ? 30_000 : 1500;
  }
  return S.payouts.some((q) => ['approved', 'sending', 'seen'].includes(q.state) || (q.state === 'paid' && !q.final)) ? 1000 : 3000;
};
function route() {
  turn++;
  drawn = '';
  slip = null;
  S.filter = 'all';
  S.find = '';
  document.querySelector('.sheet-over')?.shut();
  clearTimeout(timer);
  const t = turn,
    again = () => {
      timer = setTimeout(async () => {
        if (S.key !== null || asked()) if (!document.hidden && !document.querySelector('.sheet-over')) await tell(false);
        if (t === turn) again();
      }, pause());
    };
  const first = tell(true);
  first.then(() => t === turn && again());
  return first;
}
root.append(h('div.bar', null, h('span.brand', null, LOGO()), topLine, Feedback(), h('div.who', null, off, other)), rail, body, dock);
addEventListener('popstate', route);
document.addEventListener(
  'visibilitychange',
  () => !document.hidden && body.firstChild && !document.querySelector('.sheet-over') && tell(false),
);
route().then(() => setTimeout(() => root.classList.add('stands'), 700));
