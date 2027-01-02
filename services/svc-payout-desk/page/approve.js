import { h, short } from './kit.js';
import { D } from './money.js';
import { Approvers, Happened, Problems } from './now.js';
import { load, redraw, show, title } from './page.js';
import { List } from './people.js';
import { Hero } from './picture.js';
import { api } from './service.js';
import {
  Act,
  copy,
  dayWord,
  EVERYBODY,
  isLess,
  KV,
  left,
  memory,
  no,
  NO_VALUE,
  Pane,
  peopleIn,
  plain,
  Said,
  same,
  Small,
  some,
  TxLink,
  untilFinal,
  usdc,
  when,
} from './shared.js';
import { wallet } from './wallet.js';

// ---------- whoever approves
const TITLES = {
  draft: 'The firm is still working on this list. You have nothing to do.',
  awaiting_approval: 'Waiting for approval',
  approved: 'Everybody has approved.',
  sending: 'Everybody has approved. It is on its way.',
  seen: 'The network has it. We wait a moment to be sure.',
  paid: 'Paid',
  expired: 'The time to approve this has passed. Nothing was paid.',
  withdrawn: 'The firm has withdrawn this payout.',
  closed: 'This payout is over. It was not paid.',
};
const FIELDS = ['name', 'reference', 'address', 'amount'],
  alike = (a, b) => FIELDS.every((f) => a[f] === b[f]),
  listOf = (p) => ({
    version: p.version,
    total: p.total,
    lines: p.lines.map(({ name, reference, address, amount }) => ({ name, reference, address, amount })),
  });
/** What is different, or null. `marks`: for each line of the new list what became of it. `gone`: lines that are not in it any more. */
function compare(old, p) {
  if (old === null || (old.lines.length === p.lines.length && p.lines.every((l, i) => alike(l, old.lines[i])))) return null;
  const left_ = [...old.lines],
    take_ = (fits) => {
      const i = left_.findIndex(fits);
      return i < 0 ? null : left_.splice(i, 1)[0];
    },
    marks = new Map(),
    others = p.lines.filter((l) => !take_((o) => alike(o, l)));
  for (const f of ['reference', 'address', 'name'])
    for (const l of others)
      if (!marks.has(l) && l[f] !== null) {
        const was = take_((o) => o[f] === l[f]);
        if (was) marks.set(l, was);
      }
  for (const l of others) if (!marks.has(l)) marks.set(l, 'new');
  return { marks, gone: left_, before: old.total };
}
const place = (c) => `payout-desk:list:${c}`,
  looked = (c) => memory.get(place(c));
let sortBy = 'list';
function waitingFor({ approvers, needed }) {
  const R = { firm: "the firm's owner", second: 'the second approver', owner: 'an owner of the Safe' },
    open = approvers.filter((a) => !a.approvedAt),
    missing = needed - (approvers.length - open.length),
    all = open.map((a) => `${R[a.role]} ${short(a.address)}`);
  return missing >= open.length ? all.join(' and ') : `${missing === 1 ? 'one' : missing} of ${all.join(', ')}`;
}
/** In practice: a button for each approver whose wallet this browser has made. */
const AS = { firm: 'as the firm’s owner', second: 'as the second approver', owner: 'as an owner' };
function practiceButtons(code, seen, err, words) {
  const { accounts } = window.standIn,
    mine = seen.payout.approval.approvers.filter((a) => !a.approvedAt && accounts.some((x) => same(x.address, a.address)));
  if (mine.length === 0)
    return Said(
      `Whoever still has to approve does it in their own browser. Your practice wallets are ${accounts.map((a) => short(a.address)).join(' and ')}.`,
    );
  return mine.map((a, i) =>
    Act(
      [h('span', null, ...words, ' '), h('small', null, AS[a.role])],
      () => approve(code, seen, a.address),
      err,
      i ? '.press.quiet.wide.two-lines' : '.main-do.two-lines',
    ),
  );
}
/** What the people of this list got in the last days, said before anybody approves. Each amount stands beside its line. */
function Lately({ lines }) {
  const got = new Map(lines.filter((l) => l.lately).map((l) => [l.address.toLowerCase(), l])),
    all = peopleIn(lines);
  if (!got.size) return null;
  const them = [...got.values()],
    one = them[0];
  return Said(
    got.size === 1
      ? [
          h('b', null, one.name ?? short(one.address)),
          ' got ',
          h('b', null, `${plain(one.lately.amount)} USDC`),
          ` ${one.lately.payouts > 1 ? 'in the last seven days' : dayWord(one.lately.paidAt)} already, in ${one.lately.title}.`,
        ]
      : [
          `${got.size === all ? 'All' : `${got.size} of the`} ${all} people were paid in the last seven days already: `,
          h('b', null, `${plain(D.say(them.reduce((sum, l) => sum + D.of(l.lately.amount), 0n)))} USDC`),
          ' in all. What each got stands beside their line.',
        ],
  );
}
let view = null;
export const viewed = () => view;
/** The newest answer. This browser remembers the first list it has seen, so that a change is said, and forgets it when the payout is over. */
export function see(code, fresh) {
  view = fresh;
  const p = fresh.payout;
  if (['withdrawn', 'closed', 'paid'].includes(p.state)) {
    memory.drop(place(code));
    memory.drop(`${place(code)}:approved`);
  } else if (p.state !== 'draft' && compare(looked(code) ?? listOf(p), p) === null) memory.set(place(code), listOf(p));
}
const own = new Set(matchMedia('(min-width: 821px)').matches ? ['ck'] : []);
/** `seen`: what stood on the page when the button was pressed. The list may change while the wallet asks. `as`: with which of the practice wallets. */
async function approve(code, seen, as) {
  const still = () => {
      if (view.payout.version !== seen.payout.version)
        throw no('changed', 'The firm has just changed this list. Nothing was signed. Look at the new one first.');
    },
    { approvers, needed } = seen.payout.approval;
  const address = await wallet.connect(as);
  still();
  const own = (a) => same(a.address, address);
  if (approvers.some((a) => own(a) && a.approvedAt) && approvers.filter((a) => a.approvedAt).length < needed)
    throw no('approved', `The wallet ${short(address)} has approved already. Choose the other approver's account in your wallet.`);
  const mine = seen.toSign.find(own);
  if (!mine) throw no('not_you', `The wallet ${short(address)} does not approve this payout. Choose the right account in your wallet.`);
  await wallet.useNetwork(seen.network);
  still();
  const signature = await wallet.signTyped(address, mine.typedData);
  await api('POST', `/v1/approvals/${code}`, { version: seen.payout.version, wallet: address, signature });
  memory.set(`${place(code)}:approved`, { address, version: seen.payout.version });
  await load();
}
export function showApproval(code) {
  const { payout: p, firm, network } = view,
    waits = p.state === 'awaiting_approval',
    old = looked(code),
    change = p.state === 'draft' ? null : compare(old, p),
    over = waits && view.toSign.length === 0 && p.approval && Date.parse(p.approval.expiresAt) <= Date.now(),
    open = waits && !over,
    known = p.total !== null,
    lacks = view.walletHolds !== null && known && isLess(view.walletHolds, p.total);
  const given = p.approval?.approvers.filter((a) => a.approvedAt).length ?? 0,
    missing = (p.approval?.needed ?? 0) - given,
    by = memory.get(`${place(code)}:approved`),
    done =
      open && missing > 0 && by?.version === p.version && p.approval.approvers.some((a) => a.approvedAt && same(a.address, by.address)),
    warnings = p.problems.filter((x) => x.level === 'warning'),
    // The list may change while the wallet asks. The answer then stands on the new page, and not only in passing.
    err = h('div.err', { 'data-said': p.id, 'data-of': `${p.version} ${p.state}` }),
    seen = view,
    count = (n, what) => (n ? `${some(n, 'line')} ${what}` : null);
  title(`Approve ${p.title}`);
  const Do = change
    ? Act(
        'I have looked at the new list',
        async () => {
          memory.set(place(code), listOf(p));
          redraw();
          showApproval(code);
        },
        err,
      )
    : done
      ? [
          h('p.said.tell', null, `You have approved. Waiting for ${waitingFor(p.approval)}.`),
          window.standIn
            ? practiceButtons(code, seen, err, ['Approve it'])
            : Act('Approve with another wallet', () => approve(code, seen), err, '.press.quiet.wide'),
        ]
      : open
        ? window.standIn
          ? practiceButtons(code, seen, err, ['Approve ', known ? `${plain(p.total)} USDC` : ''])
          : Act(['Approve ', known ? `${plain(p.total)} USDC` : ''], () => approve(code, seen), err)
        : null;
  show(
    h(
      'main.approve',
      null,
      h(
        'div.centre',
        null,
        Hero(p, { firm: firm.name }),
        List(p, { marks: change?.marks, sort: sortBy === 'large' && known ? (a, b) => (isLess(a.amount, b.amount) ? 1 : -1) : null }),
      ),
      h(
        'div.aside',
        { 'data-keep': 'aside' },
        change
          ? Pane(
              '.changed',
              'The firm has changed this list since you opened it',
              null,
              h(
                'div.body',
                null,
                Said(
                  [
                    count([...change.marks.values()].filter((m) => m !== 'new').length, 'changed'),
                    count([...change.marks.values()].filter((m) => m === 'new').length, 'new'),
                    count(change.gone.length, 'taken out'),
                  ]
                    .filter(Boolean)
                    .join(', ') || 'The lines are in another order',
                  `. The total was ${change.before === null ? 'not known' : `${plain(change.before)} USDC`} and is now ${known ? `${plain(p.total)} USDC` : 'not known'}.`,
                ),
                change.gone.length
                  ? h(
                      'div.gone',
                      null,
                      h('b', null, 'Taken out:'),
                      change.gone.map((l) =>
                        Small([l.name, l.reference, `${plain(l.amount)} USDC`, l.address].filter((x) => x !== null).join(', ')),
                      ),
                    )
                  : null,
                open ? Said('An approval that you gave for the old list does not count for this one.') : null,
              ),
            )
          : null,
        Pane(
          '.now',
          over ? 'The time to approve this is over.' : open ? 'Do you approve this list?' : TITLES[p.state],
          open ? `${given} of ${p.approval.needed}` : null,
          h(
            'div.body',
            null,
            p.note && p.state !== 'draft' && p.note !== 'Waiting for approval.' ? h(`p${waits ? '.no' : '.said'}`, null, p.note) : null,
            open && p.paysAgainFor
              ? Said('Some of them were paid before. The firm pays them again for ', h('b', null, p.paysAgainFor), '.')
              : null,
            open ? Lately(p) : null,
            open && lacks
              ? network.practice
                ? Said('The practice money is on its way to the firm’s wallet. Nothing is paid until it is there.')
                : h('p.no', null, `The firm's wallet holds only ${plain(view.walletHolds)} USDC. Nothing is paid until there is enough.`)
              : null,
            p.approval ? Approvers(p.approval) : null,
            h(
              'div.facts',
              null,
              KV(
                'From',
                h(
                  'button.text.plain',
                  { type: 'button', title: firm.wallet, onclick: () => copy(firm.wallet, 'The address of the firm’s wallet is copied.') },
                  short(firm.wallet),
                  firm.walletKind === 'safe' ? ', a Safe (a wallet with several owners)' : '',
                ),
              ),
              view.walletHolds !== null ? KV('It holds', usdc(view.walletHolds)) : null,
              p.approval && open ? KV('Until', `${when(p.approval.expiresAt)}, ${left(p.approval.expiresAt)} left`) : null,
              p.transaction ? KV('Transaction', TxLink(p.transaction)) : null,
              p.state === 'paid' && p.result
                ? KV('Paid', usdc(p.result.paid), ` to ${some(peopleIn(p.lines.filter((l) => l.state === 'paid')), 'person', 'people')}`)
                : null,
            ),
            p.state === 'paid' && p.result?.returnedPeople > 0
              ? Said(
                  `Came back: ${plain(p.result.returned)} USDC. USDC refused ${p.result.returnedPeople} of the addresses${p.final ? ', and the firm has that money back.' : `. In about ${untilFinal()} that is certain.`}`,
                )
              : null,
            open
              ? [
                  Said(
                    'Your approval lets one contract take ',
                    h('b', null, known ? `${plain(p.total)} USDC` : 'the total'),
                    ' from the firm’s wallet, once. It pays exactly this list in the same moment and keeps nothing. Your wallet cannot show the whole list, so check it on this page. Signing costs nothing.',
                  ),
                  Said(
                    'The last approval starts the payout at once, and that cannot be undone. If the firm changes the list after everybody has approved, whoever kept the approvals can still send this list until ',
                    when(p.approval.expiresAt),
                    '. Only one of the two can ever be paid.',
                  ),
                  Said(EVERYBODY(network.practice)),
                ]
              : null,
            Do ? h('div.after-do', null, Do) : null,
            err,
          ),
        ),
        open && view.newer.length
          ? Pane(
              '.newer',
              'After this list the firm made another one with the same people',
              null,
              h(
                'div.body',
                null,
                Said('If both are paid, they get both. Ask the firm if you are not sure that this is meant.'),
                Problems(view.newer.map((x) => ({ ...x, level: 'warning' }))),
              ),
            )
          : null,
        open && warnings.length
          ? Pane(
              '.accepted',
              'The firm has accepted these warnings',
              `${p.warnings}`,
              h('div.body', null, Problems(warnings.slice(0, 100))),
            )
          : null,
        p.approval
          ? Pane(
              '.number',
              'Check number of this list',
              null,
              h(
                'div.body',
                null,
                h('code.no-is', null, p.approval.authorization),
                Small(
                  !open || network.practice
                    ? 'It belongs to exactly this list.'
                    : firm.walletKind === 'safe'
                      ? 'It belongs to exactly this list. The wallet of an owner of the Safe shows another number: see "Check it yourself".'
                      : 'It belongs to exactly this list. Your wallet must show the same one.',
                ),
                open && view.terms && !network.practice
                  ? h(
                      'details.ck',
                      { open: own.has('ck'), ontoggle: (e) => (e.target.open ? own.add('ck') : own.delete('ck')) },
                      h('summary', null, h('b', null, 'Check it yourself'), h('span', null, 'without trusting this page')),
                      h(
                        'p',
                        null,
                        'If you do not want to trust this page: take the list from your own colleague and run this on your own computer. It prints everything your wallet must show. Compare every line, not only the check number, and sign nothing that differs. The firm’s own wallet shows the check number as "nonce", a second approver’s as "authorization". Owners of a Safe see another number, which is printed as well.',
                      ),
                      h(
                        'div.raw',
                        null,
                        `npm run fingerprint -- list.csv ${network.contract} ${firm.wallet} ${view.terms.payout} ${view.terms.secondApprover ?? 'none'} ${view.terms.validBefore}`,
                      ),
                      h(
                        'p',
                        null,
                        'The contract, the wallet and the second approver in that line come from this page too. Check them against what your firm wrote down when it started.',
                      ),
                    )
                  : null,
                h('p.small.quietly', null, NO_VALUE(network.name, network.practice)),
              ),
            )
          : null,
        open || p.state === 'draft' ? null : Happened(p),
      ),
    ),
    `approve ${code}`,
  );
}
