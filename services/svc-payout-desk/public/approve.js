import { h, show, ApiError, api, memory, wallet, when, money, heading, short, txLink, action, isLess, untilFinal } from './common.js';

/** What an approver sees before signing. The wallet itself shows only the total and the contract, so the list has to be read here. */
const code = /^\/approve\/([A-Za-z0-9_-]{6,40})$/.exec(location.pathname)?.[1] ?? null;
let view = null;
// Says who sends the payouts here, and so who pays the network's fee. Null while it could not be read: then the page doesn't say who pays.
let config = null;
let drawn = '';

/**
 * The list that this person has looked at here. When the firm asks for another one, the page says what is different and offers nothing to
 * approve before they have looked again. This browser remembers it, so a reload changes nothing. It is forgotten when the payout is over.
 */
const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
const place = `payout-desk:list:${code}`;
let looked = memory.get(store, place);
/** The wallet that approved here, and which version of the list. */
let approvedBy = memory.get(store, `${place}:approved`);
const listOf = (p) => ({
  version: p.version,
  total: p.total,
  lines: p.lines.map(({ name, reference, address, amount }) => ({ name, reference, address, amount })),
});
const lookedAt = (p) => {
  looked = listOf(p);
  memory.set(store, place, looked);
};
const FIELDS = ['name', 'reference', 'address', 'amount'];
const alike = (a, b) => FIELDS.every((f) => a[f] === b[f]);
/** What is different, or null. `marks`: for each line of the new list what became of it. `gone`: lines that are not in it any more. */
function compare(old, p) {
  if (old === null || (old.lines.length === p.lines.length && p.lines.every((l, i) => alike(l, old.lines[i])))) return null;
  const left = [...old.lines];
  const take = (fits) => {
    const i = left.findIndex(fits);
    return i < 0 ? null : left.splice(i, 1)[0];
  };
  const marks = new Map();
  const others = p.lines.filter((l) => !take((o) => alike(o, l)));
  // The same payment with something changed: by its reference first, then by the address, then by the name.
  for (const f of ['reference', 'address', 'name'])
    for (const l of others)
      if (!marks.has(l) && l[f] !== null) {
        const was = take((o) => o[f] === l[f]);
        if (was) marks.set(l, was);
      }
  for (const l of others) if (!marks.has(l)) marks.set(l, 'new');
  return { marks, gone: left, before: old.total };
}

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
const row = (name, ...value) => h('div', { className: 'row' }, h('dt', {}, name), h('dd', {}, ...value));

/** `seen`: what stood on the page when the button was pressed. The list may change while the wallet asks. */
async function approve(seen) {
  const still = () => {
    if (view.payout.version !== seen.payout.version)
      throw new ApiError('changed', 'The firm has just changed this list. Nothing was signed. Look at the new one first.');
  };
  const address = await wallet.connect();
  still();
  const own = (a) => a.address.toLowerCase() === address.toLowerCase();
  const { approvers, needed } = seen.payout.approval;
  if (approvers.some((a) => own(a) && a.approvedAt) && approvers.filter((a) => a.approvedAt).length < needed)
    throw new ApiError(
      'approved',
      `The wallet ${short(address)} has approved already. Choose the other approver's account in your wallet.`,
    );
  const mine = seen.toSign.find(own);
  if (!mine)
    throw new ApiError('not_you', `The wallet ${short(address)} does not approve this payout. Choose the right account in your wallet.`);
  await wallet.useNetwork(seen.network);
  still();
  const signature = await wallet.signTyped(address, mine.typedData);
  await api('POST', `/v1/approvals/${code}`, { version: seen.payout.version, wallet: address, signature });
  approvedBy = { address, version: seen.payout.version };
  memory.set(store, `${place}:approved`, approvedBy);
  await load();
}

const ROLES = { firm: "the firm's owner", second: 'the second approver', owner: 'an owner of the Safe' };
/** Who still has to approve. Of a Safe with more owners than it needs, any of them can. */
function waitingFor({ approvers, needed }) {
  const open = approvers.filter((a) => !a.approvedAt);
  const missing = needed - (approvers.length - open.length);
  const all = open.map((a) => `${ROLES[a.role]} ${short(a.address)}`);
  if (missing >= open.length) return all.join(' and ');
  return `${missing === 1 ? 'one' : missing} of ${all.join(', ')}`;
}

/** What a changed line said before. */
const was = (now, old) =>
  h(
    'div',
    { className: 'small' },
    `before: ${FIELDS.filter((f) => now[f] !== old[f])
      .map((f) => (f === 'amount' ? money(old[f]) : (old[f] ?? `no ${f}`)))
      .join(', ')}`,
  );
function people(lines, marks = new Map()) {
  return h(
    'div',
    { className: 'scroll' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, ...['', 'Name', 'Reference', 'Address', 'USDC', ''].map(heading))),
      h(
        'tbody',
        {},
        ...lines.map((l) =>
          h(
            'tr',
            {},
            h('td', { className: 'number' }, String(l.line)),
            h('td', {}, l.name ?? ''),
            h('td', {}, l.reference ?? ''),
            h('td', { className: 'mono' }, l.address),
            h('td', { className: 'number' }, l.amount),
            h(
              'td',
              {},
              l.newAddress && !['seen', 'paid'].includes(l.state) && h('span', { className: 'tag new' }, 'never paid before'),
              marks.has(l) &&
                h('div', {}, h('span', { className: 'tag changed' }, marks.get(l) === 'new' ? 'new in this list' : 'changed')),
              marks.has(l) && marks.get(l) !== 'new' && was(l, marks.get(l)),
            ),
          ),
        ),
      ),
    ),
  );
}

function draw() {
  const { payout: p, firm, network } = view;
  const waits = p.state === 'awaiting_approval';
  // While the firm still works on the list there is nothing to compare.
  const change = p.state === 'draft' ? null : compare(looked, p);
  // An approval that has ended stays "waiting" until it is certain that nobody used it. The server has nothing to sign any more.
  const over = waits && view.toSign.length === 0 && p.approval && new Date(p.approval.expiresAt) <= new Date();
  const open = waits && !over;
  const known = p.total !== null;
  const short_ = view.walletHolds !== null && known && isLess(view.walletHolds, p.total);
  const given = p.approval?.approvers.filter((a) => a.approvedAt).length ?? 0;
  const missing = (p.approval?.needed ?? 0) - given;
  // Whoever has approved here and waits for somebody else. A Safe can forget an approval, so the server has to say that it counts.
  const done =
    open &&
    missing > 0 &&
    approvedBy?.version === p.version &&
    p.approval.approvers.some((a) => a.approvedAt && a.address.toLowerCase() === approvedBy.address.toLowerCase());
  const largest = known ? [...p.lines].sort((a, b) => (isLess(a.amount, b.amount) ? 1 : -1)).slice(0, 10) : [];
  const warnings = p.problems.filter((x) => x.level === 'warning');
  show(
    'view',
    h('p', { className: 'shop' }, firm.name),
    h('h1', {}, p.title),
    known && h('p', { className: 'amount' }, p.total, h('span', {}, ` USDC to ${p.people} people`)),
    h('p', { className: 'big' }, over ? 'The time to approve this is over.' : TITLES[p.state]),
    open &&
      given > 0 &&
      missing > 0 &&
      h('p', { className: 'direct' }, `${missing === 1 ? 'One more approval is' : `${missing} more approvals are`} needed.`),
    change &&
      h(
        'section',
        { className: 'attention', id: 'changed' },
        h('h2', {}, 'The firm has changed this list since you opened it'),
        h(
          'p',
          {},
          [
            [[...change.marks.values()].filter((m) => m !== 'new').length, 'changed'],
            [[...change.marks.values()].filter((m) => m === 'new').length, 'new'],
            [change.gone.length, 'taken out'],
          ]
            .filter(([n]) => n > 0)
            .map(([n, what]) => `${n} ${n === 1 ? 'line' : 'lines'} ${what}`)
            .join(', ') || 'The lines are in another order',
          `. The total was ${change.before === null ? 'not known' : money(change.before)} and is now ${known ? money(p.total) : 'not known'}.`,
        ),
        change.marks.size > 0 && people([...change.marks.keys()], change.marks),
        change.gone.length > 0 && h('p', {}, 'Taken out:'),
        change.gone.length > 0 &&
          h(
            'ul',
            {},
            ...change.gone.map((l) => h('li', {}, [l.name, l.reference, money(l.amount), l.address].filter((x) => x !== null).join(', '))),
          ),
        open && h('p', {}, 'An approval that you gave for the old list does not count for this one.'),
      ),
    // While it waits for approval the note says why it has to be approved again, or that it cannot be.
    // Of a draft it says what the firm has to do.
    p.note && p.state !== 'draft' && h('p', { className: waits && p.note !== 'Waiting for approval.' ? 'problem' : '' }, p.note),
    open &&
      short_ &&
      h('p', { className: 'problem' }, `The firm's wallet holds only ${money(view.walletHolds)}. Nothing is paid until there is enough.`),
    h(
      'dl',
      {},
      row(
        'From',
        h('span', { className: 'mono' }, firm.wallet),
        firm.walletKind === 'safe' ? ', a Safe (a wallet with several owners)' : '',
      ),
      view.walletHolds !== null && row('It holds', money(view.walletHolds)),
      p.networkCost &&
        row(
          'Network fee',
          `${p.networkCost.eth}${network.practice ? '' : ' test'} ETH${
            !p.networkCost.estimated
              ? ''
              : config === null
                ? ', about.'
                : config.relayer === 'off'
                  ? ", about. The firm's own wallet pays it, because the firm sends the payout itself."
                  : ', about. We pay it when we send the payout.'
          }`,
        ),
      p.approval &&
        row(
          'Approvals',
          `${given} of ${p.approval.needed}`,
          ...p.approval.approvers.map((a) =>
            h(
              'div',
              { className: 'small' },
              h('span', { className: 'mono' }, short(a.address)),
              a.approvedAt ? ` approved ${when(a.approvedAt)}` : ' has not approved',
            ),
          ),
        ),
      p.approval && open && row('Until', when(p.approval.expiresAt)),
      !network.practice && row('Network', `${network.name}, a test network. This money has no value.`),
      p.approval &&
        row(
          'Check number of this list',
          h('span', { className: 'mono' }, p.approval.authorization),
          h(
            'div',
            { className: 'small' },
            firm.walletKind === 'safe'
              ? 'It belongs to exactly this list. The wallet of an owner of the Safe shows another number: see "Check it yourself".'
              : `It belongs to exactly this list.${network.practice ? '' : ' Your wallet must show the same one.'}`,
          ),
        ),
      p.transaction && row('Transaction', txLink(p.transaction)),
      p.state === 'paid' && p.result && row('Paid', `${money(p.result.paid)} to ${p.result.paidPeople} people`),
      p.state === 'paid' &&
        p.result?.returnedPeople > 0 &&
        row(
          'Not paid',
          `${money(p.result.returned)}. USDC refused ${p.result.returnedPeople} of the addresses${
            p.final ? ', and the firm has that money back.' : `. In about ${untilFinal(network.practice)} that is certain.`
          }`,
        ),
    ),
    open &&
      view.newer.length > 0 &&
      h(
        'section',
        { className: 'attention', id: 'newer' },
        h('h2', {}, 'After this list the firm made another one with the same people'),
        h('p', {}, 'If both are paid, they get both. Ask the firm if you are not sure that this is meant.'),
        h('ul', {}, ...view.newer.map((x) => h('li', {}, `Line ${x.line}: `, x.message))),
      ),
    open &&
      warnings.length > 0 &&
      h(
        'section',
        { className: 'attention' },
        h('h2', {}, 'The firm has accepted these warnings'),
        h('ul', {}, ...warnings.slice(0, 100).map((x) => h('li', {}, x.line === null ? '' : `Line ${x.line}: `, x.message))),
      ),
    open &&
      h(
        'p',
        { className: 'small' },
        `Your approval lets one contract take ${known ? money(p.total) : 'the total'} from the firm's wallet, once. It pays exactly this list in the same moment and keeps nothing. Your wallet cannot show the whole list, so check it on this page. Signing costs nothing.`,
      ),
    open &&
      p.approval &&
      h(
        'p',
        { className: 'small' },
        `The last approval starts the payout at once, and that cannot be undone. If the firm changes the list after everybody has approved, whoever kept the approvals can still send this list until ${when(p.approval.expiresAt)}. Only one of the two can ever be paid.`,
      ),
    open &&
      view.terms &&
      !network.practice &&
      h(
        'details',
        {},
        h('summary', {}, 'Check it yourself'),
        h(
          'p',
          { className: 'small' },
          'If you do not want to trust this page: take the list from your own colleague and run this on your own computer. It prints everything your wallet must show. Compare every line, not only the check number, and sign nothing that differs. The firm\'s own wallet shows the check number as "nonce", a second approver\'s as "authorization". Owners of a Safe see another number, which is printed as well.',
        ),
        h(
          'p',
          { className: 'mono' },
          `npm run fingerprint -- list.csv ${network.contract} ${firm.wallet} ${view.terms.payout} ${view.terms.secondApprover ?? 'none'} ${view.terms.validBefore}`,
        ),
        h(
          'p',
          { className: 'small' },
          'The contract, the wallet and the second approver in that line come from this page too. Check them against what your firm wrote down when it started.',
        ),
      ),
    p.people > 10 && known && h('section', {}, h('h2', {}, 'The ten largest'), people(largest, change?.marks)),
    h('h2', {}, p.people > 10 ? 'Everybody' : 'People'),
    people(p.lines, change?.marks),
  );
  const seen = view;
  const button = change
    ? action('I have looked at the new list', async () => {
        lookedAt(p);
        draw();
      })
    : action(`Approve ${known ? money(p.total) : ''}`, () => approve(seen));
  if (done && !change)
    return show(
      'action',
      h('p', { className: 'direct' }, `You have approved. Waiting for ${waitingFor(p.approval)}.`),
      network.practice && h('p', { className: 'small' }, 'That is you as well: choose “A second approver” at the top of this page.'),
      // For two approvers at one computer.
      h(
        'div',
        { className: 'actions' },
        action('Approve with another wallet', () => approve(seen), { className: 'quiet' }),
      ),
    );
  show('action', open ? h('div', { className: 'actions' }, button) : null);
}

async function load() {
  if (code === null) return show('view', h('p', {}, 'This is not an approval link.'));
  const [fresh, known] = await Promise.all([api('GET', `/v1/approvals/${code}`), config ?? api('GET', '/v1/config').catch(() => null)]);
  view = fresh;
  config = known;
  const p = fresh.payout;
  if (['withdrawn', 'closed', 'paid'].includes(p.state)) for (const key of [place, `${place}:approved`]) store?.removeItem(key);
  // The first list that is seen here, or the same one asked for again.
  else if (p.state !== 'draft' && compare(looked ?? listOf(p), p) === null) lookedAt(p);
  const now = JSON.stringify([
    fresh.payout.state,
    fresh.payout.version,
    fresh.payout.approval,
    fresh.walletHolds,
    fresh.payout.transaction,
    fresh.payout.note,
    fresh.newer,
    known?.relayer,
  ]);
  if (now === drawn) return;
  drawn = now;
  draw();
}

const fail = (err) => show('view', h('p', { className: 'problem', role: 'alert' }, err.message));
load().catch(fail);
const refresh = () => !document.hidden && view && load().catch(() => undefined);
setInterval(refresh, 2_000);
document.addEventListener('visibilitychange', refresh);
