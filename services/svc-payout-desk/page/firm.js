import { arrived, insteadWords, lacksSecond, paidWords, perPerson, totalOf } from './arrived.js';
import { About, Change } from './change.js';
import { h, short } from './kit.js';
import { D } from './money.js';
import { Making } from './new.js';
import { Happened, jump, Now } from './now.js';
import { go, redraw, show, title } from './page.js';
import { List } from './people.js';
import { Hero, insteadOf, insteadOfIt, isBack } from './picture.js';
import { api } from './service.js';
import {
  Address,
  big,
  call,
  coins,
  copy,
  dayOf,
  FREE,
  KV,
  no,
  NEVER_SEND,
  NO_VALUE,
  oncePerPerson,
  Pane,
  plain,
  Press,
  read_,
  S,
  Small,
  some,
  STATES,
  toast,
  usdc,
} from './shared.js';
import { wallet } from './wallet.js';

// ---------- the rooms of the firm
/** `settings`: what the wallet signs for. Without them it only signs in. For a Safe one of its owners signs. */
export async function signed(safe, settings) {
  const address = await wallet.connect();
  await wallet.useNetwork({ ...S.config, name: S.config.network });
  const { message } = await api('POST', '/v1/sign-in', { wallet: address, ...(safe ? { safe } : {}), ...(settings ? { settings } : {}) });
  return { message, signature: await wallet.signText(address, message) };
}
export async function saveSettings(next) {
  const wrong = (what, why) => {
    throw no('settings', `${what}: ${why}`);
  };
  if (next.secondApprover && !/^0x[0-9a-fA-F]{40}$/.test(next.secondApprover))
    wrong('Second approver', 'This is not a wallet address. It starts with 0x and has 40 more characters.');
  for (const [what, limit] of [
    ['Most USDC for one person', next.maxPerPerson],
    ['Most USDC for one payout', next.maxPerPayout],
  ]) {
    if (limit === null) continue;
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(limit))
      wrong(
        what,
        `"${limit}" can be ${limit.replace('.', '')} or ${limit.replace(/\.?0+$/, '')}. Write it without the point, or with other decimals.`,
      );
    if (!/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(limit)) wrong(what, 'Write the limit as a plain number, like 1000.50.');
  }
  Object.assign(S.firm, await api('POST', '/v1/firm/settings', await signed(S.firm.walletKind === 'safe' ? S.firm.wallet : null, next)));
  redraw();
  toast('Saved. The approver and the limits count for payouts you ask approval for from now on.');
}
/** The service lists the newest of them. */
const LISTED = 100;
const PAID_LISTS = 50;
/** The lists that were paid, for who got what. One that is final cannot change any more, so it is asked for once. */
export async function paidLists() {
  const missing = S.payouts
    .filter((q) => q.state === 'paid')
    .slice(0, PAID_LISTS)
    .filter((q) => !S.paid.get(q.id)?.final);
  for (let i = 0; i < missing.length; i += 10)
    await Promise.all(missing.slice(i, i + 10).map(async ({ id }) => S.paid.set(id, await call('GET', `/v1/payouts/${id}`))));
}
/** What is known of drafts with one thing to fix, by their id. `of`: the list and the check it was read from. `total`: null while a line is wrong. */
const drafts = new Map();
/**
 * The list of all payouts says of a draft what the draft says itself. The service counts a missing second person among what has to be fixed and
 * gives no total then; only the whole payout tells it from a wrong line. `open`: the one that stands on the page, which is the newest.
 */
export async function asTheyStand(payouts, open) {
  const one = payouts.filter((q) => q.state === 'draft' && q.errors === 1),
    of_ = (q) => `${q.version} ${q.errors}`,
    keep = (p) => drafts.set(p.id, { of: of_(p), total: lacksSecond(p) ? totalOf(p) : null });
  if (open) keep(open);
  const missing = one.filter((q) => drafts.get(q.id)?.of !== of_(q));
  for (let i = 0; i < missing.length; i += 10)
    await Promise.all(
      // Without an answer the row stays as the service gave it, and the next look asks again.
      missing.slice(i, i + 10).map(({ id }) => call('GET', `/v1/payouts/${id}`).then(keep, () => null)),
    );
  return payouts.map((q) => {
    const is = one.includes(q) ? drafts.get(q.id) : null;
    return is?.of === of_(q) && is.total !== null ? { ...q, errors: 0, total: is.total } : q;
  });
}
/** What each address got the last time before this payout. */
export function lastTimes(p) {
  const map = new Map();
  for (const q of S.payouts)
    if (q.id !== p.id && q.createdAt < p.createdAt)
      for (const l of S.paid.get(q.id)?.lines ?? [])
        if (l.state === 'paid' && !map.has(l.address.toLowerCase())) map.set(l.address.toLowerCase(), { amount: l.amount, title: q.title });
  return map.size ? map : null;
}
/** The newest paid list of the same kind: at least half of its people are in this one too. */
function sameKind(p) {
  for (const q of S.payouts) {
    const v = q.id === p.id || q.createdAt >= p.createdAt ? null : S.paid.get(q.id);
    if (!v || v.people < 5) continue;
    const here = new Set(p.lines.map((l) => l.address.toLowerCase())),
      names = new Set(p.lines.map((l) => l.name).filter(Boolean)),
      gone = v.lines.filter((l) => !here.has(l.address.toLowerCase()) && !names.has(l.name));
    if (gone.length * 2 <= v.people) return { of: v, gone };
  }
  return null;
}
/** Who did not get it the last time, and whether somebody has seen to it since. */
function cameBack(v) {
  const them = v.lines.filter(isBack),
    who = oncePerPerson(them),
    by = insteadOfIt(v);
  if (!them.length) return null;
  return h(
    'div.last-back',
    null,
    h(
      'div.kv.tells',
      null,
      h('span', null, 'Came back then'),
      h('b', null, `${who.length === 1 ? (who[0].name ?? short(who[0].address)) : `${who.length} people`}, ${plain(arrived(v).returned)}`),
    ),
    Small(
      by?.state === 'paid' && !arrived(by).back
        ? `Paid instead in ${by.title}, ${dayOf(by.createdAt)}.`
        : by
          ? `Instead of it there is ${by.title}: ${stateWords(by).toLowerCase()}.`
          : 'Not paid since.',
    ),
  );
}
/** What a person would compare by hand before a list goes out: who gets much more or less than the last time, who is new, and who is missing. */
function Since(p, since) {
  if (!since || p.people < 5) return null;
  const rows = p.lines
      .map((l) => {
        const was = S.before?.get(l.address.toLowerCase()),
          a = read_(l, p);
        return was && a ? { l, was: D.of(was.amount), by: D.of(a) - D.of(was.amount) } : null;
      })
      .filter((x) => x && x.by !== 0n)
      .sort((a, b) => {
        const [x, y] = [a, b].map((q) => (q.by < 0n ? -q.by : q.by));
        return x < y ? 1 : x > y ? -1 : 0;
      }),
    fresh = oncePerPerson(p.lines.filter((l) => l.newAddress)),
    who = (l) => l.name ?? short(l.address),
    names = (ls) => `${ls.slice(0, 4).map(who).join(', ')}${ls.length > 4 ? ` and ${ls.length - 4} more` : ''}`;
  return Pane(
    '.since',
    'Against the last time',
    since.of.title,
    h(
      'div.body',
      null,
      cameBack(since.of),
      since.gone.length
        ? h('div.kv.tells', null, h('span', null, 'Not in this list'), h('b', null, names(oncePerPerson(since.gone))))
        : null,
      fresh.length ? h('div.kv.tells', null, h('span', null, 'Never paid before'), h('b', null, names(fresh))) : null,
      rows.length
        ? h(
            'div.rows-of',
            null,
            rows
              .slice(0, 5)
              .map(({ l, was, by }) =>
                h(
                  'button.more-less',
                  { type: 'button', onclick: () => jump(l.line) },
                  h('span', null, who(l)),
                  h('small', null, `${plain(D.say(was))} before`),
                  h('b', null, `${by < 0n ? '−' : '+'}${plain(D.say(by < 0n ? -by : by))}`),
                ),
              ),
          )
        : null,
    ),
  );
}
export const stateWords = (q) =>
  q.state === 'draft' && q.errors
    ? `Draft, ${q.errors} to fix`
    : q.state === 'paid'
      ? paidWords(q)
      : // Short enough for the list of all payouts. The payout itself says it in full.
        q.state === 'closed'
        ? 'Over, not paid'
        : STATES[q.state];
/** Rose as long as nothing takes the place of what came back. */
const mood = (s, q) =>
  s === 'paid'
    ? arrived(q).back && !insteadOfIt(q)
      ? '.bad'
      : '.good'
    : ['expired', 'withdrawn', 'closed'].includes(s)
      ? '.off'
      : '.wait';
export function Side(on) {
  const who = perPerson([...S.paid.values()]),
    sum = who.reduce((n, x) => n + x.sum, 0n),
    more = S.payouts.filter((q) => q.state === 'paid').length > PAID_LISTS || S.payouts.length >= LISTED,
    most = who[0]?.sum ?? 1n;
  return h(
    'div.side',
    null,
    Pane(
      '.all',
      'Payouts',
      Press('New payout', () => go('#new'), '.main-do.slim'),
      h(
        'div.list',
        { 'data-keep': 'side' },
        S.payouts.length
          ? S.payouts.map((q) => {
              const is = arrived(q),
                from = insteadOf(q);
              return h(
                'button.one',
                { type: 'button', 'aria-current': q.id === on ? 'page' : null, onclick: () => go(`#/${q.id}`) },
                h(
                  'span',
                  null,
                  h('b', null, q.title),
                  h('small', null, h(`i.dot${mood(q.state, q)}`), stateWords(q)),
                  from ? h('small.instead', null, insteadWords(from)) : null,
                ),
                h(
                  'span.n',
                  null,
                  h('b', null, is.amount === null ? '–' : coins(is.amount)),
                  h(
                    'small',
                    null,
                    is.back ? null : some(q.people, 'payment'),
                    h('i.day', null, `${is.back ? '' : ', '}${dayOf(q.createdAt)}`),
                  ),
                ),
              );
            })
          : h(
              'div.empty',
              null,
              h('b', null, 'No payout yet'),
              h('span', null, 'Your first list is checked before anybody has to approve it.'),
            ),
      ),
    ),
    who.length
      ? Pane(
          '.so-far',
          more ? 'Paid in the newest payouts' : 'Paid so far',
          some(who.length, 'person', 'people'),
          h('div.fig', null, big(D.say(sum))),
          h(
            'div.list',
            { 'data-keep': 'who' },
            who.map((x) =>
              h(
                'div.bar-of',
                { title: `${x.name ?? ''} ${x.address}, ${some(x.times, 'payment')}` },
                h('span', null, x.name ?? short(x.address)),
                h('i.share', null, h('i', { style: `width:${Number((x.sum * 1000n) / most) / 10}%` })),
                h('b', null, coins(D.say(x.sum))),
              ),
            ),
          ),
        )
      : null,
    Pane(
      '.from',
      'Pays from',
      S.firm.walletKind === 'safe' ? 'a Safe' : 'your own wallet',
      h(
        'div.body',
        null,
        h(
          'button.addr-line',
          { type: 'button', title: 'Copy the address', onclick: () => copy(S.firm.wallet, 'The address of the firm’s wallet is copied.') },
          Address(S.firm.wallet),
        ),
        S.firm.holds === null
          ? null
          : // What practice gives at the first sign-in is in the next block.
            S.config.practice && S.payouts.length === 0 && D.of(S.firm.holds) === 0n
            ? KV(usdc(S.config.practicePurse), 'on the way')
            : KV('It holds', usdc(S.firm.holds)),
        Small('We never hold the money. ', NEVER_SEND),
        h('p.small.quietly', null, NO_VALUE(S.config.network, S.config.practice)),
      ),
    ),
  );
}
export function showPayouts() {
  title(S.p?.title ?? 'Payouts');
  const p = S.p,
    since = p && FREE.includes(p.state) ? sameKind(p) : null;
  if (!p) return S.payouts.length ? show(h('main.desk.no-one', null, Side(null))) : show(Making(), 'new');
  show(
    h(
      'main.desk.has-one',
      null,
      Side(p.id),
      h('div.centre', null, Hero(p, { before: S.before, since }), List(p, { mine: true, before: S.before })),
      h(
        'div.aside',
        { 'data-keep': 'aside' },
        Now(p),
        Since(p, since),
        Change(p),
        About(p),
        ['draft', 'awaiting_approval'].includes(p.state) ? null : Happened(p, S.statement?.paidAt),
      ),
    ),
    p.id,
  );
}
