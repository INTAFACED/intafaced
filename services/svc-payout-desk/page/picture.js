import { arrived, insteadWords, lacksSecond, readable, totalOf } from './arrived.js';
import { h, short } from './kit.js';
import { big, coins, isLess, Pane, peopleIn, plain, read_, S, some, timeOf, untilFinal, when } from './shared.js';

// ---------- the picture: one column for each person, all filled in the same moment
/** Its height is the amount. Hollow while nothing is sent; they all fill at once, because it is one transaction. The small line is what somebody got the last time. */
export function Picture(p, { before = null, on = () => {} } = {}) {
  const el = h('div.people'),
    amounts = p.lines.map((l) => read_(l, p)),
    top = Math.max(
      ...amounts.map((a) => Number(a ?? 0)),
      ...p.lines.map((l) => Number(before?.get(l.address?.toLowerCase())?.amount ?? 0)),
      0.000001,
    ),
    n = p.lines.length;
  const tall = (v) => `${Math.max(1.5, (100 * Number(v)) / top)}%`,
    cols = p.lines.map((l, k) => {
      const was = before?.get(l.address.toLowerCase()),
        a = amounts[k];
      return h(
        'div.col',
        {
          'data-line': String(l.line),
          onpointerenter: () => on(l.line),
          onpointerleave: () => on(null),
          title: n > 24 ? `${l.name ?? short(l.address)}: ${a ? plain(a) : l.amount}` : null,
        },
        h('span.a', null, a ? (n > 6 ? plain(a).replace(/(\.\d\d)\d+$/, '$1…') : plain(a)) : l.amount || '?'),
        h(
          'span.well',
          null,
          h('i', { style: `height:${a ? tall(a) : '34%'}` }, h('u')),
          was ? h('s', { style: `bottom:${tall(was.amount)}`, title: `Last time ${plain(was.amount)}` }) : null,
        ),
        h('span.b', null, l.name ?? short(l.address)),
      );
    });
  el.append(...cols);
  el.dataset.many = n <= 20 ? 'few' : n <= 60 ? 'some' : 'lots';
  el.style.setProperty('--n', n);
  el.now = (q) => {
    el.dataset.state = q.state;
    const bad = new Map();
    for (const x of q.problems)
      if (x.line !== null && q.state !== 'paid') {
        if (bad.get(x.line) !== 'error') bad.set(x.line, x.level);
      }
    q.lines.forEach((l, i) => {
      cols[i].className = `col${bad.get(l.line) === 'error' ? ' error' : ''}${['refused', 'returned'].includes(l.state) ? ' back' : ''}`;
    });
  };
  el.at = (line) => {
    for (const c of cols) c.classList.toggle('on', c.dataset.line === String(line));
    el.classList.toggle('lit', line !== null);
  };
  el.now(p);
  return el;
}
let picture = { of: '', el: null };
const pictureOf = (p, o) => {
  const of_ = `${p.id} ${p.version} ${o?.before?.size ?? 0}`;
  if (picture.of !== of_) picture = { of: of_, el: Picture(p, { ...o, on: light }) };
  else picture.el.now(p);
  return picture.el;
};
/** The same person in the picture and in the list. */
export function light(line, from) {
  picture.el?.at(line);
  for (const r of document.querySelectorAll('.the-list .row')) r.classList.toggle('on', r.dataset.line === String(line));
  if (!from && line !== null) document.querySelector(`.the-list .row[data-line="${line}"]`)?.scrollIntoView({ block: 'nearest' });
}

export const isBack = (l) => ['refused', 'returned'].includes(l.state);
/** The payout whose payment came back and that this one takes the place of. */
export const insteadOf = (q) => {
  return (q.retryOf && S.payouts.find((x) => x.id === q.retryOf && arrived(x).back)) || null;
};
/** And the other way round: what took the place of the payments that came back in this one. */
export const insteadOfIt = (q) => S.payouts.find((x) => x.retryOf === q.id && x.state !== 'closed') ?? null;

/** The four steps, and where this payout stands. */
function Steps(p) {
  const s = p.state,
    given = p.approval?.approvers.filter((a) => a.approvedAt) ?? [],
    need = p.approval?.needed ?? null,
    over = ['expired', 'withdrawn', 'closed'].includes(s),
    done = ['approved', 'sending', 'seen', 'paid'].includes(s),
    step = (k, name, words) => h(`span.${k}`, null, h('b', null, name), words);
  return h(
    'div.stages',
    null,
    step(
      s === 'draft' ? 'on' : 'done',
      'List',
      s === 'draft'
        ? p.errors && !lacksSecond(p)
          ? `${p.errors} to fix`
          : p.warnings
            ? `${new Set(p.problems.filter((x) => x.level === 'warning').map((x) => x.line)).size} to read`
            : 'checked'
        : `checked, ${some(peopleIn(p.lines), 'person', 'people')}`,
    ),
    step(
      over ? 'bad' : done ? 'done' : s === 'draft' ? 'next' : 'on',
      'Approved',
      s === 'expired'
        ? 'the time ended'
        : s === 'withdrawn' || s === 'closed'
          ? 'the firm withdrew it'
          : need
            ? `${given.length} of ${need}${done && given.length ? `, ${timeOf(given.at(-1).approvedAt)}` : ''}`
            : 'by everybody who has to',
    ),
    step(
      s === 'paid' ? 'done' : ['approved', 'sending', 'seen'].includes(s) ? 'on' : 'next',
      'Paid',
      s === 'paid'
        ? S.statement
          ? when(S.statement.paidAt)
          : 'all at once'
        : s === 'approved'
          ? p.noteCode === 'sent_in_a_moment'
            ? 'in a moment'
            : 'it waits'
          : s === 'sending'
            ? 'on its way'
            : s === 'seen'
              ? 'the network has it'
              : 'all in one moment',
    ),
    step(
      p.final && s === 'paid' ? 'done' : s === 'paid' ? 'on' : 'next',
      'Final',
      p.final && s === 'paid' ? 'nobody can change it' : `about ${untilFinal()} later`,
    ),
  );
}
const HeadFig = (words, value, small) =>
  h('div.side-fig', null, h('span', null, words), h('b', null, value), small ? h('small', null, small) : null);
export function Hero(p, { firm = null, before = null, since = null } = {}) {
  const is = arrived(p),
    total = totalOf(p),
    // The service gives no total while a line is wrong. What can be read is added up all the same, and what is missing in it is said.
    so = total === null ? readable(p) : null,
    known = p.lines.filter((l) => read_(l, p) !== null && !(p.state === 'paid' && isBack(l))),
    from = insteadOf(p),
    most = [...known].sort((a, b) => (isLess(a.amount, b.amount) ? 1 : -1)),
    // Among amounts of which some cannot be read, nobody knows which one is the largest.
    all = p.lines.every((l) => read_(l, p) !== null),
    first = all ? most[0] : undefined,
    last = all ? most.at(-1) : undefined,
    who = (l) => l.name ?? short(l.address),
    fresh = peopleIn(p.lines.filter((l) => l.newAddress)),
    people = peopleIn(p.lines),
    paid = is.back ? peopleIn(p.lines.filter((l) => !isBack(l))) : people;
  return Pane(
    '.hero',
    null,
    null,
    h(
      'div.h-head',
      null,
      h(
        'div',
        null,
        h(
          'h1',
          null,
          firm
            ? [h('b', null, firm), ' pays ', p.title === 'Payout' ? 'this list' : p.title]
            : [p.title, h('small', null, `made ${when(p.createdAt)}`)],
        ),
        h(
          'div.fig',
          null,
          so === null
            ? big(is.amount ?? total)
            : so.known
              ? h(so.missing ? 'span.open' : 'span', null, big(so.sum))
              : h('span.open', null, 'No total yet'),
        ),
        h(
          'p.read',
          null,
          so?.missing && so.known
            ? h(
                'span',
                null,
                h('b', null, `No total yet: ${some(so.missing, 'amount')}`),
                ' can’t be read and ',
                so.missing === 1 ? 'is' : 'are',
                ' left out.',
              )
            : null,
          h(
            'span',
            null,
            'to ',
            h('b', null, !is.back ? some(people, 'person', 'people') : is.people ? `${paid} of ${people} people` : 'nobody'),
            is.people > paid ? ` in ${is.people} payments` : null,
            total === null
              ? `, ${some(p.errors, 'thing')} to fix first`
              : lacksSecond(p)
                ? ', with a second person who approves it'
                : is.people
                  ? ', in one transaction'
                  : null,
          ),
          is.back
            ? h(
                'span.came-back',
                null,
                h('b', null, `${is.back > people - paid ? some(is.back, 'payment') : is.back} came back`),
                `, ${plain(is.returned)} USDC`,
              )
            : null,
          from ? h('span', null, insteadWords(from)) : null,
          since && p.people <= 60 ? h('span.key-was', null, h('i'), 'what each got the last time') : null,
        ),
      ),
      first && p.people > 1 ? HeadFig('Largest', coins(first.amount), who(first)) : null,
      last && p.people > 1 ? HeadFig('Smallest', coins(last.amount), who(last)) : null,
      p.state === 'paid' || p.people === 1
        ? null
        : HeadFig('Never paid before', String(fresh), fresh === 1 ? who(p.lines.find((l) => l.newAddress)) : 'by this firm'),
      p.networkCost
        ? HeadFig(
            'Network fee',
            [p.networkCost.eth],
            `ETH${!p.networkCost.estimated ? '' : S.config.relayer !== 'off' ? ', about. We pay it' : firm ? ', about. The firm pays it' : ', about. You pay it'}`,
          )
        : null,
    ),
    p.people > 1 ? pictureOf(p, { before: since ? before : null }) : null,
    Steps(p),
  );
}
