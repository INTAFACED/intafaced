import { saveSettings } from './firm.js';
import { h, Mark, put, short } from './kit.js';
import { load } from './page.js';
import { Act, call, copy, no, Pane, plain, Press, S, Said, Small, when } from './shared.js';

/** Whoever practises is the second person as well. */
export const takeSecond = (input) => {
  const other = window.standIn?.accounts[1];
  return other
    ? h(
        'div.acts',
        null,
        Press(`Take my own “${other.who}”`, () => {
          input.value = other.address;
          input.dispatchEvent(new Event('input'));
        }),
      )
    : null;
};
const CAN = [
  ['The firm’s wallet', 'every payout', 'adds, changes, withdraws', 'yes', 'yes'],
  ['The second approver', 'the lists whose link you send', '', 'yes', ''],
  ['A key for your server', 'every payout', 'adds, changes, withdraws', 'never', ''],
  ['A key that may only add lists', 'the ones it added', 'adds', 'never', ''],
  ['Whoever has the link to an approval page', 'that one list', '', '', ''],
  ['Each person you pay', 'their own payment', '', '', ''],
  ['We', 'every payout', '', 'never', ''],
];
const Can = () =>
  Pane(
    '.can',
    'Who can do what',
    null,
    h(
      'div.can-of',
      null,
      ['', 'Sees', 'Lists', 'Approves', 'Changes these settings'].map((x) => h('span.c-head', null, x)),
      CAN.flatMap((c) =>
        c.map((x, i) =>
          h(
            `span${i && !x ? '.none' : ''}${i ? (x === 'yes' ? '.is' : x === 'never' ? '.never' : '') : '.c-who'}`,
            { 'data-of': ['', 'Sees', 'Lists', 'Approves', 'Settings'][i] },
            x || '–',
          ),
        ),
      ),
      h(
        'p.small',
        null,
        'Money leaves the firm’s wallet only with the signatures of everybody who has to approve, for exactly the list they signed. The approval sits in the wallets and not with us.',
      ),
    ),
  );
export function Settings() {
  const f = S.firm,
    c = S.config,
    err = h('div.err'),
    safe = f.walletKind === 'safe',
    field = (words, small, input) => h('label.set', null, h('span', null, h('b', null, words), small), h('span.field.tall', null, input)),
    input = (value, placeholder, more = {}) =>
      h('input', { value: value ?? '', placeholder, autocomplete: 'off', spellcheck: 'false', ...more });
  const name = input(f.name, '', { maxLength: 100 }),
    second = input(f.secondApprover, '0x… or empty'),
    person = input(f.maxPerPerson, `at most ${c.maxPerPerson}`),
    payout = input(f.maxPerPayout, `at most ${c.maxPerPayout}`);
  return h(
    'div.centre.settings',
    null,
    Pane(
      '.set-of',
      'Settings',
      'each change is signed by the firm’s wallet',
      h(
        'div.body',
        null,
        field('Name', 'A new one shows at once everywhere, also on old payouts.', name),
        safe
          ? Said('You pay from a Safe. The Safe itself says how many owners must approve.')
          : field(
              'Second approver',
              `Then nobody is paid without both of you.${c.twoApproversFrom === null ? '' : ` From ${plain(c.twoApproversFrom).replace('.00', '')} USDC on it takes two in any case.`}`,
              second,
            ),
        safe || !window.standIn?.accounts[1] ? null : h('div.set.own-second', null, h('span'), takeSecond(second)),
        field('Most USDC for one person', 'Empty: no limit of your own.', person),
        field('Most USDC for one payout', 'Empty: no limit of your own.', payout),
        err,
        h(
          'div.foot',
          null,
          Small('The approver and the limits count for payouts you ask approval for from now on.'),
          Act(
            'Save, with your wallet',
            async () => {
              const next = {
                name: name.value.trim() || f.name,
                secondApprover: safe ? null : second.value.trim() || null,
                maxPerPerson: person.value.trim() || null,
                maxPerPayout: payout.value.trim() || null,
              };
              if (Object.entries(next).every(([k, v]) => (v ?? '').toLowerCase() === (f[k] ?? '').toLowerCase()) && next.name === f.name)
                throw no('same', 'Nothing here is different from before, so there is nothing to save.');
              await saveSettings(next);
              await load();
            },
            err,
            '.main-do.slim',
          ),
        ),
      ),
    ),
    Can(),
  );
}
const TELLS = [
  ['payout.approved', 'everybody has approved'],
  ['payout.paid', 'the network has paid it'],
  ['payout.final', 'nothing can take it back any more'],
  ['payout.reopened', 'the network dropped it before it was final'],
  ['payout.expired', 'the approval ended'],
  ['payout.closed', 'over for good, not paid'],
];
export function Server() {
  const err = h('div.err'),
    secret = h('div.secret'),
    mine = h('div.mine'),
    url = h('input', { placeholder: 'https://…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Address of your server' }),
    NAMES = { session: 'Signed in', full: 'Key', prepare: 'Key that may only add lists' };
  const fresh = async () => {
    const [{ keys }, { webhooks }] = await Promise.all([call('GET', '/v1/keys'), call('GET', '/v1/webhooks')]),
      end = (words, path) =>
        Act(
          words,
          async () => {
            await call('POST', path);
            await fresh();
          },
          err,
          '.press.quiet',
        );
    put(
      mine,
      keys.map((k) =>
        h(
          'div.kv',
          null,
          h('span', null, `${NAMES[k.scope]} …${k.ending}`, h('small', null, `${k.own ? 'this page, ' : ''}until ${when(k.expiresAt)}`)),
          k.own ? null : end('Shut', `/v1/keys/${k.id}/shut`),
        ),
      ),
      webhooks.map((w) =>
        h(
          'div.kv',
          null,
          h('span', null, w.url, h('small', null, `messages, set up by ${short(w.madeBy)}`)),
          end('Remove', `/v1/webhooks/${w.id}/remove`),
        ),
      ),
    );
  };
  const once = (words, value, after) =>
      put(
        secret,
        h(
          'div.once',
          null,
          h('b', null, words),
          h('code', null, value),
          h(
            'div.kv',
            null,
            h('span', null, after),
            Press('Copy', () => copy(value, 'Copied. It is not shown again.')),
          ),
        ),
      ),
    key = (scope, words) =>
      Act(
        words,
        async () => {
          const { apiKey, expiresAt } = await call('POST', '/v1/keys', { scope, revokeOthers: false });
          once('Shown once. Keep it on your server.', apiKey, `It works until ${when(expiresAt)}.`);
          await fresh();
        },
        err,
        '.press.quiet',
      );
  fresh().catch((e) => put(err, h('p.no', null, e.message)));
  return h(
    'div.aside',
    { 'data-keep': 'aside' },
    Pane(
      '.server',
      'For your own server',
      null,
      h(
        'div.body',
        null,
        Said('No key can approve or pay. That always takes a wallet.'),
        h('div.acts', null, key('full', 'New key'), key('prepare', 'New key that may only add lists')),
        secret,
        mine,
      ),
    ),
    Pane(
      '.hooks',
      'Tell my server when a payout changes',
      null,
      h(
        'div.body',
        null,
        h('label.field.tall', null, Mark('link'), url),
        h(
          'div.after-do',
          null,
          Act(
            'Send messages to my server',
            async () => {
              const { secret: s } = await call('POST', '/v1/webhooks', { url: url.value.trim() });
              once('Your server checks each message with this.', s, 'Shown once.');
              await fresh();
            },
            err,
            '.press.quiet.wide',
          ),
        ),
        err,
        h(
          'div.tells-it',
          null,
          TELLS.map(([k, w]) => h('div.kv', null, h('span', null, w), h('code', null, k))),
        ),
        Small('A message says what happened to which payout. No list and no person is in it.'),
      ),
    ),
  );
}
