// A customer of a rehearsal who uses the public address alone: signs up with the code from their post box, connects a wallet
// of their own, puts TEST money at the stand-in exchange and trades. An answer that never came is asked for again with the
// same signed action, as the app does, so nothing here can send an order twice by itself.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { SITE } from './settings.mjs';
import { exchange, pause } from './stack.mjs';

const { generatePrivateKey, privateKeyToAccount } = createRequire(new URL('../../apps/customer/package.json', import.meta.url))(
  'viem/accounts',
);
export const MARKET = 'BTC-PERP';
export const deposit = async (owner, amount) => {
  const { venue, chainId } = await exchange('/venue');
  const account = { venueId: venue.id, owner, subAccount: null };
  await exchange('/test/deposit', { account, asset: 'USDC', amount, depositRef: `${chainId}:0x${randomBytes(32).toString('hex')}:0` });
};
/** Signed and handed over at the exchange itself, without us. */
async function pastUs(owner, role, by, intent) {
  const { venue } = await exchange('/venue');
  const address = by.address.toLowerCase();
  const prepared = await exchange('/prepare', {
    account: { venueId: venue.id, owner, subAccount: null },
    signer: { role, address },
    intent,
  });
  const { domain, types, primaryType, message } = prepared.typedData;
  const signature = await by.signTypedData({ domain, types, primaryType, message });
  const sent = await exchange('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: address } });
  if (!sent.accepted) throw new Error(`the exchange does not take ${intent.kind}: ${JSON.stringify(sent).slice(0, 300)}`);
}
/** The real exchange opens an account with a leverage already set. Our simulator wants one signed first, so the wallet signs it there. */
export const opensWithLeverage = ({ owner, wallet }) =>
  pastUs(owner, 'owner', wallet, { kind: 'update_leverage', symbol: MARKET, leverageBps: 50_000, marginMode: 'isolated' });
const intentOf = (key, { side, amount, price, waits = false, closes = false }) => ({
  kind: 'place_order',
  symbol: MARKET,
  side,
  amount,
  price,
  ...(waits ? { type: 'limit', timeInForce: 'GTC' } : { type: 'market', timeInForce: 'IOC' }),
  reduceOnly: closes,
  clientOrderKey: key,
  builderFee: null,
});
/** The same order under the same name once more: what it would be if one of our processes had handed it over a second time. */
export const handOverAgain = ({ owner, deskKey }, { key, asked }) =>
  pastUs(owner, 'agent', privateKeyToAccount(deskKey), intentOf(key, asked));
/** What the exchange itself has on record for a wallet. */
export const onRecord = async (owner, path, more = {}) => {
  const { venue } = await exchange('/venue');
  return (await exchange(path, { account: { venueId: venue.id, owner, subAccount: null }, ...more })).value;
};

export async function post(to, seen = 0) {
  for (let tries = 0; tries < 120; tries += 1) {
    const mails = await (await fetch(`https://mail.intafaced.test/?to=${encodeURIComponent(to)}`)).json();
    const code = mails.length > seen ? /\b(\d{6})\b/.exec(mails.at(-1).text)?.[1] : null;
    if (code) return { code, count: mails.length };
    await pause(500);
  }
  throw new Error(`no code reached ${to} within a minute`);
}

// "Being sent now" is no answer either: the app asks again then, and so does this person.
const uncertain = ({ status, body }) =>
  status === 0 || status >= 500 || body?.outcome?.definite === false || body?.intafacedCode === 'idempotency.in_progress';

export class Person {
  constructor(name) {
    this.email = `${name}@mail.intafaced.test`;
    this.password = `${randomBytes(12).toString('base64url')}-9a`;
    this.key = generatePrivateKey();
    this.wallet = privateKeyToAccount(this.key);
    this.owner = this.wallet.address.toLowerCase();
    this.deskKey = generatePrivateKey();
    this.desk = privateKeyToAccount(this.deskKey);
    this.orders = 0;
    this.cookies = {};
  }
  /** `{ status, body }`; status 0 when no answer came. */
  async call(method, path, body, again = true) {
    try {
      const res = await fetch(`${SITE}${path}`, {
        method,
        headers: {
          origin: SITE,
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          // As a browser: what this device was given to say who it is, and only to the sign-in service.
          ...(path.startsWith('/api/identity/') ? { cookie: Object.values(this.cookies).join('; ') } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      for (const one of res.headers.getSetCookie()) this.cookies[one.split('=')[0]] = one.split(';')[0];
      if (res.status === 401 && again && this.cookies.ifc_rt && !path.endsWith('auth.refresh')) {
        const fresh = await this.call('POST', '/api/identity/trpc/auth.refresh', {}, false);
        this.token = fresh.body?.result?.data?.accessToken ?? this.token;
        return this.call(method, path, body, false);
      }
      return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
    } catch (err) {
      return { status: 0, body: String(err.cause?.code ?? err.message) };
    }
  }
  async must(method, path, body) {
    const answer = await this.call(method, path, body);
    if (answer.status !== 200) {
      const words = JSON.stringify(answer.body).replace(/("\w*(?:secret|token|key)\w*"):"[^"]*"/gi, '$1:"…"');
      throw new Error(`${path} answered ${answer.status}: ${words.slice(0, 400)}`);
    }
    return answer.body.result ? answer.body.result.data : answer.body;
  }
  async signUp() {
    const auth = (what, input) => this.must('POST', `/api/identity/trpc/auth.${what}`, input);
    const { flowId } = await auth('loginCodeRequest', { identifier: this.email });
    const opened = await auth('loginWithCode', { flowId, code: (await post(this.email)).code });
    const about = {
      legalName: 'Rehearsal Person',
      country: 'DE',
      nationality: 'DE',
      dateOfBirth: '1990-05-01',
      usPerson: false,
      accountType: 'individual',
    };
    const made = await auth('signUpFinish', {
      flowId: opened.flowId,
      ticket: opened.ticket,
      email: this.email,
      password: this.password,
      ...about,
    });
    this.token = made.accessToken;
    if (made.trading?.state !== 'cleared') throw new Error(`${this.email} signed up and may not trade: ${JSON.stringify(made.trading)}`);
    return this;
  }
  async signIn() {
    this.token = (
      await this.must('POST', '/api/identity/trpc/auth.login', { identifier: this.email, password: this.password })
    ).accessToken;
  }
  /** Signs what was made ready and sends it until the exchange's own yes or no is known; `twice`: from two tabs at the same moment. */
  async sign(prepared, by, twice = false) {
    const t = prepared.prepared.typedData;
    const signature = await by.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const body = {
      actionKey: prepared.actionKey,
      signature: { digest: prepared.prepared.digest, signature, signedBy: by.address.toLowerCase() },
    };
    const until = Date.now() + 120_000;
    const send = () => this.call('POST', '/api/v1/venue/submit', body);
    for (;;) {
      const [answer] = await Promise.all(twice ? [send(), send()] : [send()]);
      if (answer.body?.outcome && !uncertain(answer)) return answer.body;
      if (!uncertain(answer))
        throw new Error(`${prepared.actionKey} was answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 400)}`);
      if (Date.now() > until) throw new Error(`no yes or no for ${prepared.actionKey}: ${JSON.stringify(answer).slice(0, 300)}`);
      await pause(500);
    }
  }
  async act(intent, actionKey) {
    const signer = { role: 'owner', address: this.owner };
    const sent = await this.sign(
      await this.must('POST', '/api/v1/venue/prepare', { owner: this.owner, signer, intent, actionKey }),
      this.wallet,
    );
    if (sent.outcome?.accepted !== true) throw new Error(`${intent.kind} was not taken: ${JSON.stringify(sent).slice(0, 400)}`);
  }
  /** Connects the wallet, puts money at the exchange and gives the desk's key and our fee their permission. */
  async openWallet(amount = '10000') {
    const protocol = (what, input) => this.must('POST', `/api/protocol/trpc/venueWallet.${what}`, input);
    const { message, challenge } = await protocol('challenge', { address: this.wallet.address, origin: SITE });
    await protocol('open', { challenge, signature: await this.wallet.signMessage({ message }) });
    await deposit(this.owner, amount);
    await opensWithLeverage(this);
    await this.sign(
      await this.must('POST', '/api/v1/venue/session/start', { owner: this.owner, agentAddress: this.desk.address }),
      this.wallet,
    );
    const { builder } = await this.must('GET', '/api/v1/venue/status');
    if (builder)
      await this.act({ kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps }, `launch:fee:${this.owner}`);
    return this;
  }
  async byDesk(intent, actionKey, twice) {
    const signer = { role: 'agent', address: this.desk.address.toLowerCase() };
    const body = { owner: this.owner, signer, intent, actionKey };
    const until = Date.now() + 120_000;
    let ready;
    // Making ready sends nothing: it is asked again while a service is away.
    while (uncertain((ready = await this.call('POST', '/api/v1/venue/prepare', body))) && Date.now() < until) await pause(500);
    if (ready.status !== 200)
      throw new Error(`${intent.kind} was not made ready: ${ready.status} ${JSON.stringify(ready.body).slice(0, 400)}`);
    return this.sign(ready.body, this.desk, twice);
  }
  /**
   * What the app asks about a market before it shows a review, and once more before it sends (`next/live/orders/facts.ts`): all at the
   * same moment, each alone. Without `asked` it is the second time, when nobody asks for the exchange's own figures again.
   */
  async look(asked) {
    const { owner } = this;
    const read = (path, more) => this.must('GET', `/api/v1/venue/${path}?${new URLSearchParams(more)}`);
    const rule = (name, input) => this.must('GET', `/api/trade/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`);
    await Promise.all([
      read('markets', {}),
      read('best-prices', { symbol: MARKET }),
      ...['positions', 'orders/open', 'account-summary', 'protection-agent', 'builder-fee-approval'].map((path) => read(path, { owner })),
      read('leverage', { owner, symbol: MARKET }),
      rule('dailyLoss.get', { owner, terms: true }),
      rule('coolDown.get', { owner }),
      rule('entryExits.list', { owner }),
    ]);
    if (asked && !asked.closes)
      await this.must('POST', '/api/v1/venue/preview', { owner, intent: intentOf(`launch:look:${owner}`, asked) });
  }
  /** One order of the desk's key: `{ key, outcome }`. */
  async order({ twice, ...asked }) {
    const key = (this.lastKey = `launch:order:${this.owner}:${(this.orders += 1)}`);
    return { key, outcome: (await this.byDesk(intentOf(key, asked), key, twice)).outcome };
  }
  /**
   * Asks for their own account and somebody else's, alone and in one gathered question, which the processes that only read answer.
   * `{ sees, own }`: every way they got to see the other one, and whether their own came.
   */
  async peek(other) {
    const place = (owner) => `/api/v1/venue/positions?owner=${owner}`;
    const both = `/api/v1/together?${[this.owner, other].map((owner) => `ask=${encodeURIComponent(place(owner))}`).join('&')}`;
    const [alone, { body }] = await Promise.all([this.call('GET', place(other)), this.call('GET', both)]);
    const [own, theirs] = body?.answers ?? [];
    const sees = [
      ...(alone.status === 200 ? [`${this.owner} sees the account of ${other}`] : []),
      ...(theirs?.status === 200 ? [`${this.owner} sees the account of ${other} in a gathered question`] : []),
    ];
    return { sees, own: own?.status === 200 };
  }
}
