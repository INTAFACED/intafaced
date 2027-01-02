import { signed } from './firm.js';
import { h, put } from './kit.js';
import { forgetForm, RULES } from './new.js';
import { go, show, title } from './page.js';
import { Picture } from './picture.js';
import { api } from './service.js';
import {
  Act,
  Address,
  call,
  coins,
  copy,
  HOME,
  LINES,
  memory,
  NO_VALUE,
  Pane,
  plain,
  Press,
  S,
  Said,
  same,
  session,
  Small,
  toast,
  two,
  usdc,
} from './shared.js';

const HOW = [
  [
    '1',
    'Your list',
    'A CSV with an address and an amount for each person. It is checked line by line, and what is wrong is said where it stands.',
  ],
  ['2', 'Approved', 'You approve it with your own wallet, and a second person does so too when you want that.'],
  ['3', 'Paid', 'One transaction pays everybody in the same moment, or nobody. Each person gets a page that shows only their own payment.'],
];
const EXAMPLE = {
  id: 'example',
  version: 1,
  state: 'draft',
  people: 11,
  total: '2246.36',
  errors: 0,
  warnings: 0,
  problems: [],
  lines: [
    ['Ada M.', '240'],
    ['Bram W.', '115.25'],
    ['Chidi O.', '88.9'],
    ['Emre K.', '410.4'],
    ['Farah H.', '172'],
    ['Hana N.', '350.75'],
    ['Jomo W.', '130.1'],
    ['Kaito M.', '308.66'],
    ['Mateo R.', '64.95'],
    ['Nadia K.', '260'],
    ['Quinn D.', '105.35'],
  ].map(([name, amount], i) => ({
    line: i + 2,
    name,
    reference: `oct-${two(i + 1)}`,
    address: `0x${'8d1f04c7b2e96a35'.slice(i, i + 4)}${'·'.repeat(4)}${'5b0ea47c3d8f1692'.slice(i, i + 4)}`,
    amount,
    state: 'waiting',
    newAddress: false,
    receiptUrl: null,
  })),
};
/** The desk that this browser had open the last time. In practice only as long as the wallet is still the same one. */
const home = (own) => {
  const it = memory.get(HOME);
  return it?.name && it.wallet && (!S.config.practice || (own && same(own.address, it.wallet))) ? it : null;
};
const PROMISE = () => [
  h('h1', null, 'Pay a whole list of people from your own wallet, in one transaction.'),
  h('p', null, 'Everybody is paid in the same moment and exactly once. We never hold the money.'),
];
export function SignIn() {
  const own = window.standIn?.accounts[0],
    c = S.config,
    back = home(own),
    err = h('div.err'),
    name = h('input', { maxLength: 100, placeholder: 'Shown to the people you pay', autocomplete: 'off' }),
    safe = h('input', { placeholder: '0x… or empty', autocomplete: 'off', spellcheck: 'false' }),
    example = Picture(EXAMPLE),
    all = (state, line) => ({ ...EXAMPLE, state, lines: EXAMPLE.lines.map((l) => ({ ...l, state: line })) }),
    rows = h('div.ex-list'),
    at = (state, line, words) => {
      example.now(all(state, line));
      put(
        rows,
        h('div.head-row', null, h('span', null, 'An example'), h('span', null, words)),
        all(state, line).lines.map((l) =>
          h(
            'div.item',
            null,
            h('span.name', null, l.name),
            h('span.l-ref', null, l.reference),
            h('span.l-addr', null, h('code.addr-of', null, l.address)),
            h('span.l-share', null, h('i.share', null, h('i', { style: `width:${(100 * Number(l.amount)) / Number(EXAMPLE.total)}%` }))),
            h('span.n', null, coins(l.amount)),
            h('span.l-state', null, h(`i.dot${line === 'paid' ? '.good' : '.wait'}`), LINES[line]),
          ),
        ),
      );
    };
  title('Payout desk');
  at('awaiting_approval', 'waiting', 'waits for the second approval');
  setTimeout(() => at('sending', 'sending', 'one transaction is on its way'), 1500);
  setTimeout(() => at('paid', 'paid', 'everybody was paid in the same moment'), 4300);
  show(
    h(
      'main.way-in',
      null,
      Pane(
        '.hero',
        null,
        null,
        h('div.ask-head', null, PROMISE()),
        example,
        rows,
        h(
          'div.three',
          null,
          HOW.map(([n, a, b]) => h('div', null, h('b', null, h('i', null, n), a), h('p', null, b))),
        ),
      ),
      h(
        'div.aside',
        null,
        Pane(
          '.door',
          back ? 'Welcome back' : c.accountsOnly ? 'Your desk' : 'Open or manage your desk',
          null,
          // A phone has one column, and there the way in comes first.
          back ? null : h('div.ask-head.phone-only', null, PROMISE()),
          h(
            'div.body',
            null,
            back
              ? [
                  h('p.home-is', null, back.name),
                  Said('Its payouts and its settings are as you left them. Sign in with the same wallet, and it opens.'),
                ]
              : null,
            back || c.accountsOnly
              ? null
              : h('label.set', null, h('span', null, h('b', null, 'Name of the firm'), 'the first time'), h('span.field.tall', null, name)),
            c.accountsOnly && !back
              ? [
                  Said('You open a new desk in INTAFACED, under Money. Is yours from before? Sign in here with its wallet.'),
                  c.appUrl ? h('p', null, h('a.text', { href: `${c.appUrl}/my/payouts` }, 'Open a desk in INTAFACED')) : null,
                ]
              : null,
            back || c.practice
              ? null
              : h(
                  'label.set',
                  null,
                  h('span', null, h('b', null, 'Safe address'), 'if the firm pays from a Safe (a wallet with several owners)'),
                  h('span.field.tall', null, safe),
                ),
            c.practice && own
              ? [
                  back || (c.accountsOnly && !window.standIn.isOld)
                    ? null
                    : Said(
                        window.standIn.isOld
                          ? 'This wallet was made for you in this browser before. If it has a desk already, that one opens, under the name it has.'
                          : `This wallet is made for you in this browser. It gets ${plain(c.practicePurse)} USDC that aren’t real when you sign in.`,
                      ),
                  h(
                    'button.addr-line',
                    {
                      type: 'button',
                      title: 'Copy the address',
                      onclick: () => copy(own.address, 'The address of your practice wallet is copied.'),
                    },
                    Address(own.address),
                  ),
                ]
              : null,
            h(
              'div.after-do',
              null,
              Act(
                back ? `Sign in to ${back.name}` : c.practice ? 'Sign in with this wallet' : 'Sign in with wallet',
                async () => {
                  const typed = name.value.trim(),
                    proof = await signed(back ? (back.isSafe ? back.wallet : '') : safe.value.trim()),
                    answer = await api('POST', '/v1/firms', { name: typed || back?.name || 'My firm', ...proof });
                  session.keep(answer.sessionKey);
                  if (!answer.created && typed && typed !== answer.firm.name)
                    toast(`This wallet has a desk already: ${answer.firm.name}. You can give it another name in Settings.`, 12_000);
                  S.p = null;
                  go('#');
                },
                err,
              ),
            ),
            back && !c.practice
              ? h(
                  'div.after-do',
                  null,
                  Press('Use another wallet or a new desk', () => {
                    memory.drop(HOME);
                    SignIn();
                  }),
                )
              : null,
            err,
            Small('Signing in moves no money. It only shows that the wallet is yours.'),
          ),
        ),
        Pane(
          '.stops',
          'What it stops before anybody pays',
          null,
          h(
            'div.body',
            null,
            RULES.map(([a, b]) => h('div.rule-is', null, h('b', null, a), h('p', null, b))),
          ),
        ),
        Pane(
          '.quiet-end',
          null,
          null,
          h(
            'div.body',
            null,
            Small(
              `At most ${c.maxPeople} people in one list, `,
              usdc(c.maxPerPerson),
              ' for one person and ',
              usdc(c.maxPerPayout),
              ' for one payout.',
            ),
            Small(NO_VALUE(c.network, c.practice)),
          ),
        ),
      ),
    ),
  );
}
/** `ended`: the sign-in was over by itself. Whoever signs out of their own accord leaves nothing in the browser; in practice the wallet is there anyway. */
export function signOut(ended) {
  if (ended !== true && !S.config?.practice) memory.drop(HOME);
  if (S.key) call('POST', '/v1/keys/self/shut').catch(() => undefined);
  session.keep(null);
  Object.assign(S, { firm: null, payouts: [], p: null, statement: null, paid: new Map(), edit: null });
  forgetForm();
  go('#');
}
