import { arrived, insteadWords, lacksSecond, paidWords, totalOf } from './arrived.js';
import { saveSettings, stateWords } from './firm.js';
import { h, Mark, short } from './kit.js';
import { D } from './money.js';
import { go, load } from './page.js';
import { refill } from './people.js';
import { insteadOf, insteadOfIt, light } from './picture.js';
import { readings } from './amounts.js';
import { csvOf, linksOf } from './csv.js';
import { payAgain } from './new.js';
import { take } from './service.js';
import {
  Act,
  BY_LINK,
  call,
  codeOf,
  copy,
  dayOf,
  EVERYBODY,
  here,
  isLess,
  KV,
  left,
  monthOf,
  no,
  Pane,
  plain,
  Press,
  S,
  Said,
  saveFile,
  Small,
  some,
  STATES,
  timeOf,
  toast,
  untilFinal,
  usdc,
  when,
} from './shared.js';
import { wallet } from './wallet.js';

// ---------- the firm's side: what has to happen now
export const jump = (line) => {
  S.filter = 'all';
  S.find = '';
  refill?.();
  const r = document.querySelector(`.the-list .row[data-line="${line}"]`);
  r?.scrollIntoView({ block: 'center' });
  light(line, true);
  r?.querySelector('input')?.focus();
};
/** What is wrong, one press from where it stands. The same sentence about many lines is said once. */
export function Problems(list) {
  const by = new Map();
  for (const x of list) {
    const k = x.line === null ? `${x.level} all ${x.message}` : `${x.level} ${x.message}`;
    by.set(k, [...(by.get(k) ?? []), x]);
  }
  const said = [...by.values()].flatMap((g) => (g.length > 2 ? [g] : g.map((x) => [x]))),
    where = (g) =>
      g[0].line === null ? 'The whole list' : g.length === 1 ? `Line ${g[0].line}` : `${g.length} lines, from line ${g[0].line} on`;
  return h(
    'div.probs',
    null,
    said
      .slice(0, 200)
      .map((g) =>
        h(
          `button.prob.${g[0].level}`,
          { type: 'button', onclick: () => g[0].line !== null && jump(g[0].line) },
          h('b', null, where(g)),
          h('span', null, g[0].message),
        ),
      ),
    said.length > 200 ? Small(`And ${said.length - 200} more.`) : null,
  );
}
const ROLE = { firm: 'The firm’s wallet', second: 'The second approver', owner: 'An owner of the Safe' };
export const Approvers = (a) =>
  h(
    'div.who-has',
    null,
    a.approvers.map((x) =>
      h(
        'div.kv',
        null,
        h(
          'span',
          null,
          Mark(x.approvedAt ? 'yes' : 'eye', x.approvedAt ? '.has' : ''),
          h('span', null, ROLE[x.role], h('small', null, short(x.address))),
        ),
        h('b', null, x.approvedAt ? `approved ${timeOf(x.approvedAt)}` : h('span.dim', null, 'has not approved')),
      ),
    ),
  );
/** `read`: the warnings were ticked. It holds for exactly these warnings of this version, so a new one has to be read too. */
let read = '';
const warningsOf = (p) => `${p.id} ${p.version} ${p.problems.map((x) => `${x.line} ${x.message}`).join('|')}`;
/** How many people these lines are, and not how many lines or warnings. */
const peopleIn = (lines) => new Set(lines.map((l) => l.address.toLowerCase())).size;
/** What a second payment to the same people is for, as somebody is writing it. */
let paidFor = { of: '', words: '' };
const spoken = (words) =>
  words
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** Whoever began with "Pay the same people again" has said it already. It still stands there to be read, and is asked for by a press of its own. */
export const isAgainFor = ({ id, version }, words) => (paidFor = { of: `${id} ${version}`, words });
/** Whether an earlier payout to these people says these words already. The service refuses them then, so they aren't offered. */
const isSaid = (twice, words) => twice.some((x) => ` ${spoken(x.earlier.title)} `.includes(` ${spoken(words)} `));
/** The next month that no earlier payout to these people is for already. */
const newMonth = (twice) => {
  let n = 1;
  while (n < 24 && isSaid(twice, monthOf(n))) n += 1;
  return monthOf(n);
};
/** Who of this list was paid for this before, what, when and in which payout, and what the new payment is for. Never only a tick: that is made in passing. */
function Again(p, twice) {
  const of_ = `${p.id} ${p.version}`,
    lines = new Map(p.lines.map((l) => [l.line, l])),
    them = [...new Set(twice.map((x) => lines.get(x.line)))],
    n = peopleIn(them),
    // Lists that were checked before the service said what somebody got have the same amount.
    gotOf = (x) => x.earlier.amount ?? lines.get(x.line).amount,
    alike = twice.every((x) => D.of(gotOf(x)) === D.of(lines.get(x.line).amount)),
    own = isSaid(twice, p.title) || p.title === 'Payout' ? [] : [p.title],
    // It stops the words of its payout for as long as somebody can still use its approval, and it can go on by itself.
    withdrawn = S.payouts.find((q) => q.state === 'withdrawn' && twice.some((x) => !x.earlier.paidAt && x.earlier.title === q.title)),
    // Whoever was paid this month is not offered this month again: that would be the slip itself.
    thisMonth = isSaid(twice, monthOf()) || twice.some((x) => !x.earlier.paidAt || monthOf(0, x.earlier.paidAt) === monthOf());
  if (paidFor.of !== of_) paidFor = { of: of_, words: '' };
  const input = h('input', {
      maxLength: 60,
      placeholder: `for example ${newMonth(twice)}`,
      autocomplete: 'off',
      'aria-label': 'What the new payment is for',
      value: paidFor.words,
      oninput: () => (paidFor.words = input.value),
    }),
    say = (words) => {
      input.value = paidFor.words = words;
      input.focus();
    };
  return h(
    'div.again',
    null,
    Said(
      p.lines.length === 1 || n === 1 ? 'This person ' : n === peopleIn(p.lines) ? 'All of them ' : `${n} of them `,
      alike
        ? `${n === 1 ? 'gets' : 'get'} the same amount from an earlier payout already:`
        : `${n === 1 ? 'is' : 'are'} in an earlier payout already. This is what ${n === 1 ? 'they get' : 'each gets'} there:`,
    ),
    h(
      'div.got',
      { 'data-keep': 'got' },
      twice.map((x) => {
        const l = lines.get(x.line);
        return h(
          'button.more-less',
          { type: 'button', onclick: () => jump(x.line) },
          h('span', null, l.name ?? short(l.address)),
          h('b', null, plain(gotOf(x))),
          h('small', null, x.earlier.paidAt ? `paid ${when(x.earlier.paidAt)}, ` : 'not paid yet and still can be, ', x.earlier.title),
        );
      }),
    ),
    withdrawn
      ? h(
          'div.instead-of',
          null,
          Small(
            h('b', null, withdrawn.title),
            ' was withdrawn, but until its approval has ended somebody who saved it could still pay it. To pay for the same thing, go on with that one: only one of its lists can ever be paid.',
          ),
          Press(`Open ${withdrawn.title}`, () => go(`#/${withdrawn.id}`), '.press.quiet.wide'),
        )
      : null,
    h(
      'label.set',
      null,
      h(
        'span',
        null,
        h('b', null, 'Pay them again? Say what for'),
        'nobody is paid twice for the same thing. A bonus or a correction is a new one',
      ),
      h('span.field.tall', null, input),
    ),
    h(
      'div.acts.chips',
      null,
      [...new Set([...(thisMonth ? [] : [monthOf()]), newMonth(twice), ...own])].map((words) => Press(words, () => say(words))),
    ),
  );
}
/** Amounts as a spreadsheet of another country writes them: read all at once, in the way that a person says, with the total before the press. */
function Commas(p, err) {
  const ways = readings(p);
  if (!ways.length) return null;
  const n = ways[0].cells.size,
    all = n === 1 ? 'it' : `all ${n}`;
  return h(
    'div.commas',
    null,
    Said(
      ways.length > 1
        ? `${some(n, 'amount')} can be read in two ways. Which one is meant?`
        : `${some(n, 'amount')} ${n === 1 ? 'is' : 'are'} written ${
            ways[0].way === 'comma' && [...ways[0].cells.keys()].some((n) => p.lines.find((l) => l.line === n).amount.includes(','))
              ? 'with a comma for the cents'
              : 'in another way than we read them'
          }. The total isn’t known yet.`,
    ),
    ways.map(({ cells, from, to, total }) =>
      Act(
        [
          `Read ${all} like this: ${from} is ${plain(to)}`,
          h('small', null, total ? `Then the list is ${plain(total)} USDC in all` : 'Other amounts are still missing'),
        ],
        async () => {
          const edit = S.edit?.of === `${p.id} ${p.version}` ? S.edit : { cells: new Map(), out: new Set() },
            read = new Map(edit.cells);
          for (const [line, amount] of cells) read.set(line, { amount, ...read.get(line) });
          await call('POST', `/v1/payouts/${p.id}/list`, { version: p.version, list: { csv: csvOf(p, { cells: read, out: edit.out }) } });
          S.edit = null;
          await load();
          toast(`${some(n, 'amount')} read${total && !edit.cells.size && !edit.out.size ? `: ${plain(total)} USDC in all` : ''}.`, 6_000);
        },
        err,
        ways.length > 1 ? '.press.quiet.wide.two-lines' : '.main-do.two-lines',
      ),
    ),
  );
}
/** Asks for approval. What the service has found in the list since it was shown stands there with the answer, to be read. */
async function request(p, { payAgainFor }) {
  try {
    await call('POST', `/v1/payouts/${p.id}/request`, {
      version: p.version,
      acceptWarnings: p.warnings,
      ...(payAgainFor ? { payAgainFor } : {}),
    });
  } catch (e) {
    await load().catch(() => null);
    if (e.code !== 'payout_desk.warnings_not_accepted') throw e;
    throw no('new-warnings', 'Nothing was asked for: something has changed since you opened this list. Read it here, then ask again.');
  }
}
export function Now(p) {
  const err = h('div.err', { 'data-said': p.id, 'data-of': `${p.version} ${p.state}` }),
    post = (path, body) => async () => {
      await call('POST', `/v1/payouts/${p.id}/${path}`, body);
      await load();
    },
    s = p.state,
    errors = p.problems.filter((x) => x.level === 'error'),
    warnings = p.problems.filter((x) => x.level === 'warning'),
    onlySecond = lacksSecond(p),
    box = (title, beside, ...kids) => Pane('.now', title, beside, h('div.body', null, ...kids, err));
  const there =
    s === 'draft' && p.people > 1 && p.lines.every((l) => errors.some((x) => x.line === l.line && x.code === 'reference_already_used'))
      ? S.payouts.find((q) => q.id !== p.id && errors.find((x) => x.code === 'reference_already_used').message.includes(`"${q.title}"`))
      : null;
  if (there)
    return box(
      'This list is already there',
      'nobody is paid twice',
      Problems(errors),
      Said('Each of these payments is in ', h('b', null, there.title), ' already. So this one cannot be paid beside it.'),
      h(
        'div.acts.after-do',
        null,
        Press(`Open ${there.title}`, () => go(`#/${there.id}`), '.main-do'),
        Act('Withdraw this one', post('withdraw'), err, '.press.quiet'),
      ),
    );
  if (s === 'draft' && errors.length && !onlySecond)
    return box(
      'To fix first',
      `${p.errors}`,
      Commas(p, err),
      Problems(errors),
      Small('Put it right in the list, where it stands. Then it is checked again as a whole.'),
    );
  if (s === 'draft') {
    const twice = warnings.filter((x) => x.earlier && x.line !== null),
      // What stands in the box about them needs no tick beside it.
      others = twice.length ? warnings.filter((x) => !x.earlier && x.code !== 'same_list_as_before') : warnings;
    const tick = h('input', {
      type: 'checkbox',
      checked: read === warningsOf(p),
      onchange: () => (read = tick.checked ? warningsOf(p) : ''),
    });
    const ask = async () => {
      if (others.length > 0 && !tick.checked) throw no('unread', 'Read the warnings first, then tick the box.');
      if (twice.length && !paidFor.words.trim())
        throw no('again', `Say first what the new payment is for, for example ${newMonth(twice)}.`);
      await request(p, { payAgainFor: twice.length ? paidFor.words.trim() : null });
      read = '';
      paidFor = { of: '', words: '' };
      await load();
      toast('Asked. Whoever has to approve can do it now.');
    };
    const lacks = onlySecond && S.firm.secondApprover === null, // named since then: asking checks the list again
      without = async () => {
        // With all of their lines: somebody who is paid for something new gets a list of their own.
        const them = new Set(twice.map((x) => p.lines.find((l) => l.line === x.line).address.toLowerCase())),
          out = new Set(p.lines.filter((l) => them.has(l.address.toLowerCase())).map((l) => l.line));
        await call('POST', `/v1/payouts/${p.id}/list`, { version: p.version, list: { csv: csvOf(p, { cells: new Map(), out }) } });
        await load();
      };
    const n = peopleIn(twice.map((x) => p.lines.find((l) => l.line === x.line))),
      all = peopleIn(p.lines);
    return box(
      lacks
        ? 'It takes a second person'
        : onlySecond
          ? 'The second person is named'
          : twice.length
            ? 'Paid before'
            : warnings.length
              ? 'To read first'
              : 'The list is right',
      twice.length && !lacks ? `${n} of ${all}` : others.length ? `${others.length}` : null,
      lacks
        ? [Said(errors[0].message.replace(' Name one in your settings.', '')), Second(err, warnings.length ? null : ask)]
        : onlySecond
          ? Said('Ask for approval now. The list is checked once more, with both of you.')
          : null,
      twice.length && !lacks ? Again(p, twice) : null,
      others.length ? Problems(others) : null,
      others.length && !lacks
        ? h(
            'label.tick',
            null,
            tick,
            h('i'),
            h(
              'span',
              null,
              `I have read ${others.length === 1 ? 'the warning' : `the ${others.length} warnings`}. These payments are right.`,
            ),
          )
        : null,
      warnings.length || onlySecond ? null : Said(p.note),
      // In practice the wallet is filled up as soon as it is needed.
      !S.config.practice && S.firm.holds !== null && totalOf(p) !== null && isLess(S.firm.holds, totalOf(p))
        ? h(
            'p.no',
            null,
            `The wallet holds ${plain(S.firm.holds)} USDC. ${plain(D.say(D.of(totalOf(p)) - D.of(S.firm.holds)))} USDC are missing: nobody is paid until all of it is there.`,
          )
        : null,
      lacks
        ? null
        : h(
            'div.acts.after-do',
            null,
            Act(twice.length ? 'Ask for approval, as a new payment' : 'Ask for approval', ask, err),
            !twice.length
              ? null
              : n < all
                ? Act(`Take ${n === 1 ? 'this one' : `these ${n}`} out`, without, err, '.press.quiet')
                : Act('Withdraw it', post('withdraw'), err, '.press.quiet'),
          ),
      Small(
        S.firm.secondApprover
          ? 'Then you and the second approver each approve it with your own wallet. Nothing moves before both have.'
          : S.firm.walletKind === 'safe'
            ? 'Then the owners of your Safe approve it. Nothing moves before.'
            : 'Then you approve it with your wallet. Nothing moves before.',
      ),
      Small(EVERYBODY(S.config.practice)),
    );
  }
  if ((s === 'awaiting_approval' || s === 'approved') && Date.parse(p.approval.expiresAt) <= Date.now())
    return box('The approval has ended', null, Approvers(p.approval), Said(p.note), Small(`It ended ${when(p.approval.expiresAt)}.`));
  if (s === 'awaiting_approval' || s === 'approved') {
    const c = codeOf(p.approveUrl),
      waits = p.noteCode && !['waiting_for_approval', 'sent_in_a_moment'].includes(p.noteCode);
    return box(
      s === 'approved' ? 'Everybody has approved' : 'It waits for approval',
      h('span.dim', null, `${p.approval.approvers.filter((a) => a.approvedAt).length} of ${p.approval.needed}`),
      Approvers(p.approval),
      waits ? h('p.no', null, p.note) : s === 'approved' ? Said(p.note) : null,
      s === 'approved'
        ? null
        : h(
            'div.acts.after-do',
            null,
            Press('Open the approval page', () => go(`/approve/${c}`), '.main-do'),
            Press([Mark('link'), 'Copy its link'], () =>
              copy(`${location.origin}/approve/${c}`, 'The link is copied. Send it to whoever has to approve.'),
            ),
          ),
      // The wallet for practice only signs, and there we always send it.
      s === 'approved' && !S.config.practice && (waits || S.config.relayer !== 'on')
        ? h(
            'div.after-do',
            null,
            Act(
              'Send it from my own wallet',
              async () => {
                const tx = await call('GET', `/v1/payouts/${p.id}/transaction`);
                const from = await wallet.connect();
                await wallet.useNetwork({ ...S.config, name: S.config.network });
                await wallet.send(from, tx.to, tx.data);
                await load();
              },
              err,
              '.press.quiet.wide',
            ),
          )
        : null,
      Small(
        `The approval ends ${when(p.approval.expiresAt)}, in ${left(p.approval.expiresAt)}. `,
        BY_LINK,
        ' ',
        EVERYBODY(S.config.practice),
      ),
    );
  }
  if (s === 'sending' || s === 'seen')
    return box(
      STATES[s],
      null,
      Said(s === 'sending' ? 'Everybody has approved. It is on its way.' : 'The network has it. We wait a moment to be sure.'),
      p.note ? Said(p.note) : null,
      Small('All of them are paid in the same moment, or nobody is.'),
    );
  if (s === 'paid') {
    const st = S.statement,
      back = p.result?.returnedPeople ?? 0,
      names = p.lines.filter((l) => ['refused', 'returned'].includes(l.state)).map((l) => l.name ?? short(l.address));
    const by = insteadOfIt(p),
      from = insteadOf(p);
    return box(
      back ? paidWords(p) : p.people === 1 ? 'Paid' : 'Everybody is paid',
      p.final ? 'final' : 'not final yet',
      p.note ? h('p.said.tell', null, p.note) : null,
      st
        ? h(
            `p.said${st.check.matches === false ? '.no' : ''}`,
            null,
            st.check.matches === null
              ? 'We cannot prove that right now. Look again in a moment.'
              : !st.check.matches
                ? st.check.differences.join(' ')
                : st.lines.every((l) => l.state === 'paid')
                  ? `The network confirms: each person got the amount in this list (${some(st.check.transfersRead, 'transfer')} read just now).`
                  : `The network confirms: ${st.check.transfersRead} people got the amount in this list, and USDC refused the ${back === 1 ? 'other one' : 'others'}.`,
          )
        : null,
      back
        ? h(
            'div.back-is',
            null,
            KV('Came back', usdc(p.result.returned)),
            Said(
              `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}: USDC refused their address${p.final ? ', and you have that money back.' : `. In about ${untilFinal()} that is certain. Until then the network can still change it, so do not pay them again yet.`}`,
            ),
            by
              ? Said(
                  by.state === 'paid' && !arrived(by).back ? 'Paid instead in ' : 'Instead of it there is ',
                  h('b', null, by.title),
                  by.state === 'paid' && !arrived(by).back ? `, ${dayOf(by.createdAt)}.` : `: ${stateWords(by).toLowerCase()}.`,
                )
              : null,
          )
        : null,
      from
        ? Said('It is ', insteadWords(from), ' from ', h('b', null, from.title), `. That money never arrived, so nobody is paid twice.`)
        : null,
      h(
        'div.after-do',
        null,
        Act(
          [Mark('save'), 'Download the statement'],
          async () => {
            const blob = await take(`/v1/payouts/${p.id}/statement.csv`, { authorization: `Bearer ${S.key}` }),
              text = (await blob.text()).replace(/^\ufeff/, ''),
              // For a program it is the time in London. Here it is the one on this screen, with how far that is from there.
              own = text.replace(/\b20\d\d-\d\d-\d\dT[\d:.]+Z(?=,)/g, here);
            saveFile(fileOf('payout', p), new Blob([`\ufeff${own}`], { type: 'text/csv' }));
          },
          err,
        ),
      ),
      Links(p),
      back && p.final && !p.retriedBy
        ? h(
            'div.after-do',
            null,
            Act(
              back === 1 ? 'Pay the one that came back' : `Pay the ${back} that came back`,
              async () => {
                const made = await call('POST', `/v1/payouts/${p.id}/retry`);
                go(`#/${made.id}`);
              },
              err,
              '.press.quiet.wide',
            ),
          )
        : null,
      p.retriedBy
        ? h(
            'div.after-do',
            null,
            Press(by ? `Open ${by.title}` : 'Open the payout instead of it', () => go(`#/${p.retriedBy}`), '.press.quiet.wide'),
          )
        : null,
      // Until then the network can still change it, and the note above says to wait.
      p.final && p.lines.some((l) => l.state === 'paid')
        ? h(
            'div.after-do',
            null,
            Press('Pay these people again', () => payAgain(p), '.press.quiet.wide'),
          )
        : null,
    );
  }
  return box(
    STATES[s],
    null,
    p.note ? Said(p.note) : null,
    s === 'expired'
      ? h(
          'div.after-do',
          null,
          Act(
            'Ask for approval again',
            async () => {
              await request(p, { payAgainFor: p.paysAgainFor });
              await load();
            },
            err,
          ),
        )
      : null,
    s === 'withdrawn'
      ? h(
          'div.after-do',
          null,
          Act('Take it up again', post('take-up'), err),
          Small('It is a draft again then, and everybody approves it anew. Only one of its lists can ever be paid.'),
        )
      : null,
    s === 'withdrawn' || s === 'closed'
      ? h(
          'div.after-do',
          null,
          Press('Make a new one', () => go('#new'), '.press.quiet.wide'),
        )
      : null,
  );
}
const fileOf = (what, p) => `${what}-${p.title.replace(/[^\w-]+/g, '-')}.csv`;
/** Everybody's own page at once, to send each of them theirs. */
function Links(p) {
  if (!p.lines.every((l) => l.receiptUrl)) return null;
  const all = p.lines.map((l) => `${l.name ?? short(l.address)}: ${l.receiptUrl}`).join('\n');
  return h(
    'div.links',
    null,
    h(
      'div.acts',
      null,
      Press([Mark('link'), p.people === 1 ? 'Copy the personal link' : `Copy all ${p.people} links`], () =>
        copy(all, p.people === 1 ? 'The link is copied.' : `${p.people} links are copied, one line for each person.`),
      ),
      p.people === 1
        ? null
        : Press('Save them as a file', () => saveFile(fileOf('links', p), new Blob([linksOf(p)], { type: 'text/csv' }))),
    ),
    Small(p.people === 1 ? 'It shows only this payment.' : 'Each link shows one payment. Send everybody only their own.'),
  );
}
/** What has happened, with its times, and what is still to come. */
export function Happened(p, paidAt = null) {
  const s = p.state,
    a = p.approval,
    over = ['expired', 'withdrawn', 'closed'].includes(s),
    row = (k, words, at) => h(`div.ev.${k}`, null, h('i'), h('span', null, words), h('small', null, at)),
    given = (a?.approvers ?? []).filter((x) => x.approvedAt).sort((x, y) => (x.approvedAt < y.approvedAt ? -1 : 1)),
    names = p.lines.filter((l) => ['refused', 'returned'].includes(l.state)).length;
  return Pane(
    '.happened',
    'What happened',
    null,
    h(
      'div.body',
      null,
      h(
        'div.evs',
        null,
        row('done', `The list was made, ${some(p.people, 'person', 'people')}`, when(p.createdAt)),
        given.map((x) => row('done', `${ROLE[x.role]} approved`, when(x.approvedAt))),
        over
          ? row(
              'bad',
              s === 'expired' ? 'The approval ended. Nothing was moved' : 'The firm withdrew it',
              s === 'expired' && a ? when(a.expiresAt) : '',
            )
          : null,
        s === 'paid' || s === 'seen'
          ? row(
              s === 'paid' ? 'done' : 'on',
              names ? paidWords(p) : p.people === 1 ? 'Paid' : 'All of them paid in one transaction',
              paidAt ? when(paidAt) : p.transaction?.block ? `block ${Number(p.transaction.block).toLocaleString('en-US')}` : '',
            )
          : over
            ? null
            : row(
                ['approved', 'sending'].includes(s) ? 'on' : 'next',
                p.people === 1 ? 'Paid' : 'All of them paid in one transaction',
                s === 'sending' ? 'on its way' : '',
              ),
        over
          ? null
          : row(
              p.final && s === 'paid' ? 'done' : s === 'paid' ? 'on' : 'next',
              p.final && s === 'paid' ? 'Final: nobody can change it' : 'Final',
              p.final && s === 'paid' ? '' : `about ${untilFinal()} later`,
            ),
      ),
    ),
  );
}
/** The one setting without which a larger list cannot be paid, named where it is missing. */
let secondTyped = '';
/** `ask`: nothing else is open, so the same press goes on to asking for approval. */
function Second(err, ask) {
  const other = window.standIn?.accounts[1],
    save = async (secondApprover) => {
      await saveSettings({ name: S.firm.name, secondApprover, maxPerPerson: S.firm.maxPerPerson, maxPerPayout: S.firm.maxPerPayout });
      secondTyped = '';
    };
  const input = h('input', {
    placeholder: '0x… of the second person',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': 'Second approver',
    // The page is drawn again when something else has changed.
    value: secondTyped,
    oninput: () => (secondTyped = input.value),
  });
  return h(
    'div.second',
    null,
    other
      ? [
          Act(
            ask ? 'Take my second practice wallet and go on' : 'Take my second practice wallet',
            async () => {
              await save(other.address);
              await (ask ?? load)();
            },
            err,
          ),
          Small('You play the second person yourself then. Or name somebody else:'),
        ]
      : null,
    h('label.field.tall', null, Mark('wallet'), input),
    Act(
      'Save, with your wallet',
      async () => {
        if (!input.value.trim()) throw no('second', 'Write the wallet address of the second person first.');
        await save(input.value.trim());
        await load();
      },
      err,
      '.press.quiet.wide',
    ),
  );
}
