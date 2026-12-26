import { h, show, api, when, txLink, untilFinal } from './common.js';

/** One person's own payout. The server sends nothing about anybody else. */
const code = /^\/r\/([A-Za-z0-9_-]{6,40})$/.exec(location.pathname)?.[1] ?? null;
const STATES = {
  waiting: 'Not paid as far as we can see. The firm may still approve, send or withdraw it.',
  sending: 'On its way.',
  seen: 'The network has it, and it is not certain yet.',
  paid: 'Paid. The money is in your wallet.',
  returned: 'USDC refused your address, so the money went back to the firm. Ask the firm to pay you at another address.',
  refused: (wait) =>
    `USDC refused your address. In about ${wait} that is certain. Until then the network can still change it, and you may be paid after all: do not ask to be paid again yet.`,
  not_paid: 'Not paid. The firm withdrew it, or its approval ended.',
  listed: 'Not paid yet.',
  withdrawn:
    'The firm has withdrawn this payment. Until its approval ends, somebody who saved it could still send it. Ask the firm if you expected this money.',
  replaced: 'There is a newer version of this payout, so this link is no longer used. Ask the firm for your new link.',
};
const FINAL = ['paid', 'returned', 'replaced'];
const row = (name, ...value) => h('div', { className: 'row' }, h('dt', {}, name), h('dd', {}, ...value));

async function load() {
  if (code === null) return show('view', h('p', {}, 'This is not a payout link.'));
  const r = await api('GET', `/v1/receipts/${code}`);
  const said = STATES[r.state];
  show(
    'view',
    h('p', { className: 'shop' }, `From ${r.firm}`),
    h('h1', {}, r.title),
    h('p', { className: 'amount' }, r.amount, h('span', {}, ' USDC')),
    h('p', { className: r.state === 'paid' ? 'big direct' : 'big' }, typeof said === 'function' ? said(untilFinal(r.practice)) : said),
    r.state === 'paid' && !r.final && h('p', { className: 'small' }, `The network makes it final in about ${untilFinal(r.practice)}.`),
    ['waiting', 'listed', 'sending'].includes(r.state) &&
      h(
        'p',
        { className: 'small' },
        'You have nothing to do and nothing to pay. If this is not your address, tell the firm at once: a payment cannot be taken back.',
      ),
    h(
      'dl',
      {},
      r.name && row('For', r.name),
      row('To', h('span', { className: 'mono' }, r.address)),
      r.reference && row('Reference', r.reference),
      r.paidAt && row('Paid', when(r.paidAt)),
      r.transaction && row('Transaction', txLink(r.transaction)),
      !r.practice && row('Network', `${r.network}, a test network. This money has no value.`),
    ),
  );
  if (!FINAL.includes(r.state) || !r.final) setTimeout(again, 2_000);
}
/** For as long as our server is away as well. */
const again = () => load().catch(() => setTimeout(again, 5_000));
load().catch((err) => show('view', h('p', { className: 'problem', role: 'alert' }, err.message)));
