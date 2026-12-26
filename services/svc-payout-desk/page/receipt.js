import { h, Mark, put } from './kit.js';
import { show, title } from './page.js';
import { big, KV, NO_VALUE, Pane, S, Said, same, Small, untilFinal, when } from './shared.js';

// ---------- whoever is paid
const MINE = {
  waiting: 'Not paid as far as we can see. The firm may still approve, send or withdraw it.',
  sending: 'On its way.',
  seen: 'The network has it, and it is not certain yet.',
  paid: 'Paid. The money is in your wallet.',
  returned: 'USDC refused your address, so the money went back to the firm. Ask the firm to pay you at another address.',
  refused: () =>
    `USDC refused your address. In about ${untilFinal()} that is certain. Until then the network can still change it, and you may be paid after all: do not ask to be paid again yet.`,
  not_paid: 'Not paid. The firm withdrew it, or its approval ended.',
  listed: 'Not paid yet.',
  withdrawn:
    'The firm has withdrawn this payment. Until its approval ends, somebody who saved it could still send it. Ask the firm if you expected this money.',
  replaced: 'There is a newer version of this payout, so this link is no longer used. Ask the firm for your new link.',
};
export function showReceipt(r) {
  title(`${r.title} from ${r.firm}`);
  const s = r.state,
    good = s === 'paid',
    bad = ['returned', 'refused', 'not_paid', 'withdrawn', 'replaced'].includes(s),
    at = { listed: 0, waiting: 0, sending: 1, seen: 2, paid: r.final ? 4 : 3 }[s] ?? -1,
    steps = [
      ['Listed', 'the firm put you in its list'],
      ['Sent', 'everybody has approved'],
      ['In the network', 'it is there, a moment to be sure'],
      ['Paid', r.paidAt ? when(r.paidAt) : 'in your wallet'],
      ['Final', `about ${untilFinal()} later`],
    ];
  const answer = h('div.err', { role: 'status' }),
    compareTo = h('input', {
      placeholder: 'Paste the address from your wallet',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Your own address',
      oninput: () => {
        const t = compareTo.value.trim();
        put(
          answer,
          !t
            ? null
            : !/^0x[0-9a-fA-F]{40}$/.test(t)
              ? Small('An address is 0x and 40 more characters.')
              : same(t, r.address)
                ? h('p.yes-is', null, Mark('yes'), 'The same, all 42 characters.')
                : h('p.no', null, 'Not the same address. Tell the firm at once: a payment cannot be taken back.'),
        );
      },
    });
  if (r.final && good) steps[4][1] = 'nobody can change it';
  const Half = (a) =>
      h(
        'code.halves',
        { title: a },
        h('span', null, h('b', null, a.slice(0, 6)), a.slice(6, 21)),
        h('span', null, a.slice(21, -4), h('b', null, a.slice(-4))),
      ),
    look = `${S.config.explorerUrl}/address/${r.address}`;
  show(
    h(
      'main.receipt',
      null,
      Pane(
        `.hero${good ? '.good' : bad ? '.bad' : ''}`,
        null,
        null,
        h(
          'div.r-head',
          null,
          h('p', null, 'From ', h('b', null, r.firm)),
          h('h1', null, r.title),
          h('div.fig', null, big(r.amount)),
          h(
            'p.state',
            null,
            h(`i.dot${good ? '.good' : bad ? '.bad' : '.wait'}`),
            h('span', null, typeof MINE[s] === 'function' ? MINE[s]() : MINE[s]),
          ),
          good && !r.final ? Small(`The network makes it final in about ${untilFinal()}.`) : null,
          ['waiting', 'listed', 'sending'].includes(s)
            ? Small(
                'You have nothing to do and nothing to pay. If this is not your address, tell the firm at once: a payment cannot be taken back.',
              )
            : null,
        ),
        at >= 0
          ? h(
              'div.road',
              null,
              steps.map(([a, b], i) =>
                h(
                  `span.${i < at || (i === at && at === 4) ? 'done' : i === at ? 'on' : 'next'}`,
                  null,
                  h('b', null, a),
                  h('small', null, b),
                ),
              ),
            )
          : null,
      ),
      Pane(
        '.to',
        'To this address',
        r.name,
        h(
          'div.body',
          null,
          Half(r.address),
          h('label.field', null, Mark('find'), compareTo),
          answer,
          r.reference ? KV('Reference', r.reference) : null,
          r.paidAt ? KV('Paid', when(r.paidAt)) : null,
          r.proofUrl
            ? KV(
                'On the network',
                h('a.text', { href: r.proofUrl, target: '_blank', rel: 'noreferrer' }, r.practice ? 'This payment' : 'Payments to you'),
              )
            : null,
          r.practice ? null : KV('Network', r.network),
        ),
      ),
      Pane(
        '.only',
        'Who sees this',
        null,
        h(
          'div.body',
          null,
          Said(
            `This page shows your payment and nobody else’s. ${
              r.practice
                ? 'So does our practice network. On a public one it is different: there anybody'
                : 'The network itself is public: once you are paid, anybody'
            } can look up the whole transaction, with every address and every amount that was paid together with yours. Names are not in it.`,
          ),
        ),
      ),
      Pane(
        '.wrong-is',
        'If something is wrong',
        null,
        h(
          'div.body',
          null,
          Said(
            good || s === 'seen'
              ? `Ask ${r.firm}. A payment cannot be taken back once it is there, neither by them nor by us.`
              : `Ask ${r.firm}. Until it is sent only they can change or stop it. We never hold the money.`,
          ),
        ),
      ),
      Pane(
        '.look',
        'See it without us',
        null,
        h(
          'div.body',
          null,
          r.practice
            ? Said('On a real network anybody can look a payment up without asking us. This one is our own, for practice.')
            : Said(
                'The network’s own record shows what your address holds and every payment to it. ',
                h('a.text', { href: look, target: '_blank', rel: 'noreferrer' }, 'Look there'),
              ),
          h('p.small.quietly', null, NO_VALUE(r.network, r.practice)),
        ),
      ),
    ),
  );
}
