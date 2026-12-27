import { ListBox } from './change.js';
import { headingFor } from './amounts.js';
import { Side } from './firm.js';
import { h, Mark, put } from './kit.js';
import { go, takesFiles } from './page.js';
import { D } from './money.js';
import { isAgainFor } from './now.js';
import { Act, call, KV, least, monthOf, Pane, plain, Press, S, Small, some, usdc } from './shared.js';

/**
 * What this payout is: the one that follows the firm's newest. The key stays until it is made, so pressing twice, again after a lost answer, or in a
 * second tab makes one. `another`: the list was changed after an answer was lost, so it is not the same payout any more.
 */
let next = null,
  justMade = null;
/** So often a second tab can have been quicker. */
const TABS = 20;
const nextKey = () => {
  const newest = justMade !== null && !S.payouts.some((q) => q.id === justMade) ? justMade : (S.payouts[0]?.id ?? 'none');
  next ??= { after: newest, another: 0 };
  return `payout:after:${next.after}:${next.another}`;
};
/** Whether one person is not enough for this much, together with what they approved alone and that still counts. */
const takesTwo = (total) => {
  const from = S.config.twoApproversFrom;
  return from !== null && S.firm.aloneUsed !== null && D.of(total) + D.of(S.firm.aloneUsed) >= D.of(from);
};
let form = null;
export const forgetForm = () => {
  form = null;
  next = null;
  justMade = null;
};
function newForm() {
  const title = h('input', {
      maxLength: 100,
      placeholder: `${monthOf()} payouts`,
      autocomplete: 'off',
      'aria-label': 'Title',
      oninput: () => again(),
    }),
    made = { title, l: ListBox(), err: h('div.err'), again: null, wrote: '' },
    again = () => {
      // The references say what the payment is for, as the title does. A list that somebody has changed by hand stays as it is.
      if (made.again && made.l.box.value === made.wrote) made.wrote = made.l.box.value = startFrom(made.again, title.value.trim());
    };
  return made;
}
/** The month after the one that was paid, or a later one when that is there already. */
function nextFor(p) {
  const said = [p.paysAgainFor, p.title]
      .map((t) => /\b([A-Z][a-z]+ 20\d\d)\b/.exec(t ?? '')?.[1])
      .find((t) => t && !Number.isNaN(Date.parse(`1 ${t}`))),
    from = Math.max(
      Date.parse(said ? `1 ${said}` : p.createdAt),
      new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1).getTime(),
    ),
    // Only what was paid or still can be. A draft in another tab takes no month away.
    there = new Set([
      ...S.payouts.filter((q) => !['draft', 'expired', 'closed'].includes(q.state)).map((q) => q.title),
      ...[...S.paid.values()].map((q) => q.paysAgainFor),
    ]);
  let n = 1;
  while (there.has(monthOf(n, from))) n += 1;
  return monthOf(n, from);
}
/** The same people once more, for the next month: a list with a new reference for each of them. Nothing is asked for by this. */
export function payAgain(p) {
  form ??= newForm();
  const { l, title } = form,
    back = p.lines.length - p.lines.filter((x) => x.state === 'paid').length;
  form.again = p;
  title.value = nextFor(p);
  form.wrote = l.box.value = startFrom(p, title.value);
  l.count();
  put(
    l.said,
    Small(
      `The people and amounts of ${p.title}, for ${title.value}: change the title if it is for something else, and what is different this time in the box. Each payment has a new reference.${back ? ` ${some(back, 'person', 'people')} whose payment came back ${back === 1 ? 'is' : 'are'} not in it.` : ''}`,
    ),
  );
  if (location.hash !== '#new') return go('#new');
  l.box.focus();
  l.box.setSelectionRange(0, 0);
  l.box.scrollTop = 0;
}
/** A list that was pasted without a first row: it is put there by a press, and stands in the box to be read. */
function offerHeading(l, check) {
  const row = headingFor(l.box.value);
  if (!row) return;
  put(
    l.said,
    Press(`Put “${row.replace(/\t/g, ' ')}” above it`, () => {
      l.box.value = `${row}\n${l.box.value.trim()}`;
      l.count();
      put(l.said);
      check();
    }),
  );
}
function NewPayout() {
  form ??= newForm();
  const { l, err } = form;
  takesFiles(l.use);
  const from = S.config.twoApproversFrom,
    used = S.firm.aloneUsed ?? '0',
    second =
      from === null || S.firm.aloneUsed === null
        ? ''
        : `From ${plain(from).replace('.00', '')} USDC on a second person has to approve.${
            D.of(used) > 0n
              ? ` What you approved alone in the last hour, or can still be paid, counts with it: ${plain(used)} USDC so far.`
              : ' Two lists within an hour count together.'
          }`;
  const make = Act(
    'Check the list',
    async () => {
      const { again } = form,
        body = { title: form.title.value.trim() || 'Payout', list: l.value() };
      let made;
      // Another tab has made another list since: this one is the next after it, and nobody has to press twice.
      for (let tab = 0; !made; tab++)
        try {
          made = await call('POST', '/v1/payouts', body, { 'idempotency-key': nextKey() });
        } catch (e) {
          if (e.code === 'payout_desk.list_not_readable') offerHeading(l, () => make.click());
          if (e.code !== 'payout_desk.idempotency_key_reused' || tab === TABS) throw e;
          next.another += 1;
        }
      if (again) isAgainFor(made, body.title);
      justMade = made.id;
      next = null;
      form = null;
      go(`#/${made.id}`);
    },
    err,
  );
  return Pane(
    '.new',
    'New payout',
    'A list is checked first. Nothing moves.',
    h(
      'div.body',
      null,
      h(
        'div.two-in',
        null,
        h('label', null, h('span', null, 'Title. The people you pay see it.'), h('span.field.tall', null, form.title)),
        h('button.press.quiet.file-in', { type: 'button', onclick: l.choose }, Mark('sheet'), 'Choose a CSV file'),
      ),
      l.file,
      h('div.box-head', null, h('span', null, 'Drop a file anywhere, or paste the list here'), l.lines),
      l.said,
      h(
        'div.box',
        null,
        l.box,
        h(
          'div.ghost',
          { 'aria-hidden': 'true' },
          h(
            'div.sheet-of',
            null,
            h('b', null),
            Array.from({ length: 9 }, (_, i) =>
              h(
                'i',
                null,
                h('u', { style: `width:${[34, 42, 28, 38, 45, 31, 40, 36, 43][i]}%` }),
                h('u', { style: `width:${[20, 13, 18, 11, 16, 21, 12, 17, 14][i]}%` }),
              ),
            ),
          ),
          h('b', null, 'Drop your list here'),
          h('span', null, 'a CSV file, or paste it'),
        ),
      ),
      err,
      h('div.foot', null, h('p.small', null, second || 'The check comes first. Then you ask for approval.'), make),
    ),
  );
}
/** Where a list is made. */
export const Making = () => h('main.desk.making', null, Side(null), h('div.centre', null, NewPayout(), Stops()), Rules());
export const RULES = [
  [
    'The same person twice',
    'A reference that is paid or under way is refused, in every later list. Whoever got the same amount before is paid again only after you have said what for.',
  ],
  ['An amount with two meanings', '1.250 is 1250 in one country and 1.25 in another. We ask instead of guessing.'],
  ['An address with a slip in it', 'Its capital and small letters are a check of their own. One wrong character is refused.'],
  ['Money that would be lost', 'USDC’s own address, the payout contract, the firm’s wallet, an address that USDC refuses.'],
  ['Too much', 'More than your limit for one person or for one payout.'],
];
/** A list of before as the start of the next one: the same people, each with a reference made of what it is for and who gets it, as the service writes them too. */
function startFrom(p, words) {
  const times = new Map(),
    of_ = ({ address }) => {
      const a = address.toLowerCase(),
        nth = (times.get(a) ?? 0) + 1;
      times.set(a, nth);
      return words ? `${words}, ${a.slice(0, 8)}…${a.slice(-6)}${nth > 1 ? ` (${nth})` : ''}` : '';
    };
  // Three decimals could be thousands, so they get a fourth.
  const amount = (v) => (/\.\d{3}$/.test(v) ? `${v}0` : v);
  return [
    'name,address,reference,amount',
    ...p.lines
      .filter((l) => l.state === 'paid')
      .map((l) =>
        [l.name, l.address, of_(l), amount(l.amount)]
          .map((x) => (/[",;]/.test(x ?? '') ? `"${x.replace(/"/g, '""')}"` : (x ?? '')))
          .join(','),
      ),
  ].join('\n');
}
const Stops = () =>
  Pane(
    '.rules',
    'What the check stops',
    null,
    h(
      'div.five',
      null,
      RULES.map(([a, b]) => h('div.rule-is', null, h('b', null, a), h('p', null, b))),
    ),
  );
function Rules() {
  const { l } = form ?? {},
    fill = (text, title_) => {
      form.title.value = title_;
      form.again = null;
      l.box.value = text;
      l.count();
      put(l.said);
      l.box.focus();
      l.box.setSelectionRange(0, 0);
      l.box.scrollTop = 0;
    },
    before = S.payouts.filter((q) => S.paid.get(q.id)?.final && S.paid.get(q.id).lines.some((l) => l.state === 'paid')).slice(0, 5);
  return h(
    'div.aside',
    { 'data-keep': 'aside' },
    Pane(
      '.format',
      'How a list looks',
      'CSV',
      h(
        'div.body',
        null,
        h(
          'div.grid4',
          null,
          ['name', 'address', 'reference', 'amount'].map((t) => h('b', null, t)),
          ['Ada', '0x7c…b041', 'dec-1', '250.50', 'Bram', '0x91…3e6d', 'dec-2', '61.80'].map((t) => h('span', null, t)),
        ),
        Small(
          'The first row names the columns; address and amount are needed. A reference is what makes sure that nobody is paid twice, so give each payment its own.',
        ),
      ),
    ),
    before.length
      ? Pane(
          '.earlier',
          'Pay the same people again',
          null,
          h(
            'div.body',
            null,
            before.map((q) =>
              h(
                'button.go-to',
                {
                  type: 'button',
                  onclick: () => payAgain(S.paid.get(q.id)),
                },
                h('b', null, q.title),
                h('span', null, some(S.paid.get(q.id).lines.filter((x) => x.state === 'paid').length, 'person', 'people')),
                Mark('go'),
              ),
            ),
            Small('For the next month, with a new reference for each of them. You can change everything before it is checked.'),
          ),
        )
      : null,
    window.standIn?.list
      ? Pane(
          '.samples',
          'No list at hand?',
          null,
          h(
            'div.body',
            null,
            [
              ['Three made-up people', false],
              ['Three more', true],
            ].map(([a, isLarge]) => {
              const text = window.standIn.list(isLarge),
                total = D.say(
                  text
                    .split('\n')
                    .slice(1)
                    .reduce((sum, l) => sum + D.of(l.split(',').at(-1)), 0n),
                );
              return h(
                'button.go-to',
                { type: 'button', onclick: () => fill(text, form.title.value.trim() || a) },
                h('b', null, a),
                h(
                  'span',
                  null,
                  `${plain(total)}, ${S.firm.secondApprover ? 'two approve it' : takesTwo(total) ? 'takes a second person' : 'you approve it'}`,
                ),
                Mark('go'),
              );
            }),
          ),
        )
      : null,
    Pane(
      '.limits',
      'Your limits',
      null,
      h(
        'div.body',
        null,
        KV('People in one list', String(S.config.maxPeople)),
        KV('For one person', usdc(least(S.firm.maxPerPerson, S.config.maxPerPerson))),
        KV('For one payout', usdc(least(S.firm.maxPerPayout, S.config.maxPerPayout))),
        S.config.twoApproversFrom === null
          ? null
          : KV('Two approve', S.firm.secondApprover ? 'always' : ['from ', usdc(S.config.twoApproversFrom)]),
      ),
    ),
  );
}
