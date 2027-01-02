// The payment rooms with real-server settings: each of them asks the others with the key of its own, as its code does for a person, and no word that
// all services share lies anywhere. Somebody without a key, or with the key of a service that has no business there, hears nothing.
import { compose } from './stack.mjs';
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
const script = (asks, about) => `
import { callerKey } from '@intafaced/contracts/s2s-env';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import * as kit from '@intafaced/feature-kit';
const { freezeReader, walletStandsReader, walletOwnersReader } = kit;
const { moneyDoor } = await import('@intafaced/money-contract').catch(() => ({}));
const { user, wallet } = ${JSON.stringify(about)};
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
  for (const [service, asks] of Object.entries(ASKS)) {
    const at = ['-T', '-w', `/app/services/${service}`];
    const node = [service, 'node', '--input-type=module', '-'];
    // Whoever doesn't run here is still itself: the same image, its own settings and its own key.
    const { text } = compose(started.includes(service) ? ['exec', ...at, ...node] : ['run', '--rm', '--no-deps', ...at, ...node], {
      input: script(asks, about),
      allow: true,
    });
    const said = JSON.parse(/^SAID (.+)$/m.exec(text)?.[1] ?? 'null');
    if (!said) fail(`${service} could not ask anybody: ${text.slice(-600)}`);
    else
      for (const [whom, answer] of Object.entries(said))
        if (answer === true) note(`${service} asks ${whom}`);
        else fail(`${service} asks ${whom}: ${String(answer).slice(0, 300)}`);
  }
  // And through the front door, for the person.
  const seen = await person.must('GET', `/api/people-pay/v1/overview?from=${person.owner}`);
  if (seen.free && !seen.wallet?.cant) note(`somebody sees what their own wallet can pay with: ${JSON.stringify(seen.free)}`);
  else fail(`nobody can say what their wallet can pay with: ${JSON.stringify(seen.wallet)}`);
  await person.must('GET', '/api/get-paid/v1/morning');
  note('and what came in by their payment links');
}
