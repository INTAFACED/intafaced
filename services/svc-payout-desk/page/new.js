import { ListBox } from './change.js';
import { Side } from './firm.js';
import { h, Mark, put } from './kit.js';
import { go, takesFiles } from './page.js';
import { D } from './money.js';
import { Act, call, KV, least, Pane, plain, S, Small, some, usdc } from './shared.js';

/**
 * What this payout is: the one that follows the firm's newest. The key stays until it is made, so pressing twice, again after a lost answer, or in a
 * second tab makes one. `another`: the list was changed after an answer was lost, so it is not the same payout any more.
 */
let next = null,
  justMade = null;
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
function NewPayout() {
  form ??= {
    title: h('input', { maxLength: 100, placeholder: 'December payouts', autocomplete: 'off', 'aria-label': 'Title' }),
    l: ListBox(),
    err: h('div.err'),
  };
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
      let made;
      try {
        made = await call(
          'POST',
          '/v1/payouts',
          { title: form.title.value.trim() || 'Payout', list: l.value() },
          { 'idempotency-key': nextKey() },
        );
      } catch (e) {
        if (e.code === 'payout_desk.idempotency_key_reused') next.another += 1;
        throw e;
      }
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
/** A list of before as the start of the next one: the same people, and their references left out, because each payment needs its own. */
const startFrom = (p) =>
  [
    'name,address,reference,amount',
    ...p.lines
      .filter((l) => l.state === 'paid')
      .map((l) =>
        [l.name, l.address, '', l.amount].map((x) => (/[",;]/.test(x ?? '') ? `"${x.replace(/"/g, '""')}"` : (x ?? ''))).join(','),
      ),
  ].join('\n');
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
    fill = (text, title_, words = null) => {
      if (title_) form.title.value = title_;
      l.box.value = text;
      l.count();
      put(l.said, words ? Small(words) : null);
      l.box.focus();
      l.box.setSelectionRange(0, 0);
      l.box.scrollTop = 0;
    },
    before = S.payouts.filter((q) => S.paid.has(q.id)).slice(0, 5);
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
          'Start from an earlier one',
          null,
          h(
            'div.body',
            null,
            before.map((q) =>
              h(
                'button.go-to',
                {
                  type: 'button',
                  onclick: () =>
                    fill(
                      startFrom(S.paid.get(q.id)),
                      '',
                      `The people and amounts of ${q.title}. Change what is different this time. Whoever gets the same again: after the check you say what for, and each payment gets a new reference by itself.`,
                    ),
                },
                h('b', null, q.title),
                h('span', null, some(S.paid.get(q.id).lines.filter((x) => x.state === 'paid').length, 'person', 'people')),
                Mark('go'),
              ),
            ),
            Small('The same people, without their old references: those are used up.'),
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
          : KV(
              'A second person approves',
              S.firm.secondApprover ? 'always' : ['from ', usdc(S.config.twoApproversFrom), ' within an hour'],
            ),
      ),
    ),
  );
}
