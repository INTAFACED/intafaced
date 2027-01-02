// The payment rooms with real-server settings: each of them asks the others with the key of its own, as its code does for a person, and no word that
// all services share lies anywhere. Somebody without a key, or with the key of a service that has no business there, hears nothing.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from './bad-day.mjs';
import { ROOT, compose } from './stack.mjs';
import { Person } from './person.mjs';

/** What each asks, in its own container, with its own settings and the client that its own code uses. `{ [service]: { [words]: code } }`. */
const FROZEN = `(await freezeReader({ url: identity, service: me, secret: none, s2s }).paused(user)).now === false`;
const PURSE = `typeof (await moneyDoor({ url: money, service: me, secret: none, s2s }).purse({ userId: user, wallet })).free === 'string'`;
const ASKS = {
  'svc-money': {
    'svc-identity whether an account is frozen': FROZEN,
    'svc-notify whether somebody lost a device': `(await (await import('./dist/ways.js')).waysReader({ url: notify, secret: none, s2s, timeoutMs: 5000 })
        .gone(user, new Date(Date.now() - 60_000), new Date())) === false`,
  },
  'svc-personal-pay': {
    'svc-identity whether an account is frozen': FROZEN,
    'svc-identity what an account is called': `typeof (await new (await import('./dist/people.js')).Directory(
        { identityUrl: identity, protocolUrl: protocol, word: none, s2s }).nameOf(user)) === 'string'`,
    'svc-protocol whether a wallet is still theirs': `(await walletStandsReader({ url: protocol, service: me, secret: none, s2s }).stands(user, wallet)).stands`,
    'svc-money what a wallet has promised': PURSE,
  },
  'svc-get-paid': {
    'svc-identity whether an account is frozen': FROZEN,
    'svc-protocol whose a wallet is': `(await walletOwnersReader({ url: protocol, service: me, secret: none, s2s }).ownersOf(wallet)).includes(user)`,
    'svc-money what a wallet has promised': PURSE,
  },
  'svc-savings': { 'svc-identity whether an account is frozen': FROZEN, 'svc-money what a wallet has promised': PURSE },
  'svc-payout-desk': { 'svc-identity whether an account is frozen': FROZEN, 'svc-money what a wallet has promised': PURSE },
  'svc-onchain-desk': {
    'svc-identity whether an account is frozen': FROZEN,
    // The other way round: what isn't theirs to ask.
    'svc-money, and is refused, because it pays nobody': `(await status(money + '/s2s/v1/purse', { userId: user, wallet }, 'svc-money')) === 401`,
  },
};
/** An approval that nobody gave: identity has to look for it, and find none. Without a key it doesn't even look. */
const APPROVAL = (
  service,
) => `await asks('/trpc/actionApproval.consume', { approvalId: '${randomUUID()}', operationId: 'rehearsal', payloadHash: 'sha256:${'0'.repeat(64)}',
      targetService: '${service}', targetId: 'rehearsal', expectedVersion: '1' }, 404)`;
/** What the services that aren't written in TypeScript ask svc-identity, with the key each of them was given. Their own code signs in the walk below. */
const KEYS = {
  'svc-bank': {
    'svc-identity whether an account is frozen': `await asks('/internal/bank-freezes/' + user, null)`,
    'svc-identity who somebody is': `await asks('/internal/account/' + user, null)`,
    'svc-identity how somebody is called': `await asks('/internal/handle/' + user, null)`,
    'svc-identity which more checks somebody set up': `await asks('/internal/extra-controls/' + user, null)`,
    'svc-identity what their rank gives them': `await asks('/internal/rank/' + user + '/perks', null)`,
    'svc-identity what somebody may do': `await asks('/trpc/kyc.gates.read?input=' + encodeURIComponent(JSON.stringify({ userId: user })), null)`,
    'svc-identity who a name belongs to': `await asks('/internal/business-directory/handles', { userIds: [user] })`,
    'svc-identity for an approval': APPROVAL('svc-bank'),
  },
  'svc-ledger': { 'svc-identity for an approval': APPROVAL('svc-ledger') },
};
/** Its own settings on this machine, as compose reads them. */
const settingsOf = (service) =>
  Object.fromEntries(
    readFileSync(`${ROOT}/.env.d/${service}.env`, 'utf8')
      .split('\n')
      .flatMap((line) => {
        const [, name, value] = /^(S2S_[A-Z_]+)=(.*)$/.exec(line) ?? [];
        return name ? [[name, value.replace(/^(['"])(.*)\1$/, '$2')]] : [];
      }),
  );
const script = (asks, about, as = {}) => `
import { callerKey } from '@intafaced/contracts/s2s-env';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import * as kit from '@intafaced/feature-kit';
const { freezeReader, walletStandsReader, walletOwnersReader } = kit;
const { moneyDoor } = await import('@intafaced/money-contract').catch(() => ({}));
const { user, wallet } = ${JSON.stringify(about)};
Object.assign(process.env, ${JSON.stringify(as)});
const me = process.env.SERVICE_NAME;
const none = 'nobody here knows a word that all share';
const [identity, protocol, money, notify] = ['identity:4002', 'protocol:4012', 'money:4062', 'notify:4015'].map((at) => 'http://svc-' + at);
const s2s = callerKey(process.env, me);
if (s2s?.mode !== 'keypair') throw new Error('it has no key of its own');
if (process.env.INTERNAL_SERVICE_SECRET) throw new Error('it was given the word that all services share');
async function status(to, what, audience) {
  const [url, body] = [new URL(to), JSON.stringify(what)];
  const signed = audience ? serviceCallSigner({ service: me, audience, legacySecret: none, s2s })(body, { method: 'POST', url, contentType: 'application/json' }) : {};
  return (await fetch(url, { method: 'POST', body, headers: { ...signed, 'content-type': 'application/json' } })).status;
}
/** True: it answered as it should with our key, and refused the same question without one. */
async function asks(path, what, fine = 200) {
  const [url, body, method] = [new URL(identity + path), what ? JSON.stringify(what) : '', what ? 'POST' : 'GET'];
  const type = what ? 'application/json' : '';
  const ask = async (signed) => (await fetch(url, { method, ...(what ? { body } : {}), headers: { ...signed, ...(type ? { 'content-type': type } : {}) } })).status;
  const sign = serviceCallSigner({ service: me, audience: 'svc-identity', legacySecret: none, s2s });
  const [known, unknown] = [await ask(sign(body, { method, url, contentType: type })), await ask({})];
  return (known === fine && [401, 403].includes(unknown)) || 'with its key ' + known + ', without one ' + unknown;
}
const said = {};
${Object.entries(asks)
  .map(([words, code]) => `try { said[${JSON.stringify(words)}] = ${code}; } catch (err) { said[${JSON.stringify(words)}] = String(err); }`)
  .join('\n')}
console.log('SAID ' + JSON.stringify(said));
process.exit(0);
`;

export async function rooms({ note, fail }) {
  const person = await (await new Person('pays-from-a-wallet').signUp()).openWallet();
  const user = JSON.parse(Buffer.from(person.token.split('.')[1], 'base64url')).sub;
  const about = { user, wallet: person.owner };
  const started = compose(['ps', '--services', '--status', 'running'], { quiet: true }).stdout.split('\n');
  const tell = (service, text) => {
    const said = JSON.parse(/^SAID (.+)$/m.exec(text)?.[1] ?? 'null');
    if (!said) return fail(`${service} could not ask anybody: ${text.slice(-600)}`);
    for (const [whom, answer] of Object.entries(said))
      if (answer === true) note(`${service} asks ${whom}`);
      else fail(`${service} asks ${whom}: ${String(answer).slice(0, 300)}`);
  };
  for (const [service, asks] of Object.entries(KEYS)) {
    const as = { SERVICE_NAME: service, ...settingsOf(service) };
    const node = ['exec', '-T', '-w', '/app/services/svc-personal-pay', 'svc-personal-pay', 'node', '--input-type=module', '-'];
    tell(service, compose(node, { input: script(asks, about, as), allow: true }).text);
  }
  for (const [service, asks] of Object.entries(ASKS)) {
    const at = ['-T', '-w', `/app/services/${service}`];
    const node = [service, 'node', '--input-type=module', '-'];
    // Whoever doesn't run here is still itself: the same image, its own settings and its own key.
    const { text } = compose(started.includes(service) ? ['exec', ...at, ...node] : ['run', '--rm', '--no-deps', ...at, ...node], {
      input: script(asks, about),
      allow: true,
    });
    tell(service, text);
  }
  // And through the front door, for the person.
  const seen = await person.must('GET', `/api/people-pay/v1/overview?from=${person.owner}`);
  if (seen.free && !seen.wallet?.cant) note(`somebody sees what their own wallet can pay with: ${JSON.stringify(seen.free)}`);
  else fail(`nobody can say what their wallet can pay with: ${JSON.stringify(seen.wallet)}`);
  await person.must('GET', '/api/get-paid/v1/morning');
  note('and what came in by their payment links');
  await paysSomebody(person, user, { note, fail });
}

/**
 * The bank's own code, on the way of money from one person to another: it asks svc-ledger for their money, and svc-identity for more checks they set up
 * and for the yes that they gave with their passkey. Here is no such yes, so it has to be refused for that, and for nothing else.
 */
async function paysSomebody(person, user, { note, fail }) {
  const other = await new Person('is-paid-by-the-bank').signUp();
  const otherId = JSON.parse(Buffer.from(other.token.split('.')[1], 'base64url')).sub;
  // Nobody here shows a passport, and the bank opens with one.
  sql(`INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
    VALUES ('${user}', 'full', 'DE', 'approved', now(), 'rehearsal')`);
  await person.signIn();
  const bank = (what, input) => person.call('POST', `/api/bank/trpc/${what}`, input);
  const made = await bank('spaces.create', { assetId: 'USDC', name: 'Rehearsal' });
  const space = made.body?.result?.data?.id;
  if (!space) return fail(`the bank opens no space: ${made.status} ${JSON.stringify(made.body).slice(0, 400)}`);
  const pay = (more) =>
    bank('transfers.toUser', { transferId: `rehearsal-${randomUUID()}`, fromSpaceId: space, toUserId: otherId, amount: '1', ...more });
  for (const [words, more, code] of [
    ['somebody pays another person: the bank asks for a yes of theirs first', {}, 'bank.step_up_required'],
    // Had svc-identity not known who asks, this would be `bank.step_up_unavailable`.
    ['with a yes that nobody gave it asks svc-identity, which knows of none', { stepUpApprovalId: randomUUID() }, 'bank.step_up_required'],
  ]) {
    const { status, body } = await pay(more);
    const text = JSON.stringify(body);
    if (text.includes(code)) note(`${words} (${code})`);
    else fail(`${words}: ${status} ${text.slice(0, 500)}`);
  }
}
