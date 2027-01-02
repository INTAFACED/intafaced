// A customer of a rehearsal who uses the public address alone: signs up with the code from their post box, connects a wallet
// of their own, puts TEST money at the stand-in exchange and trades. An answer that never came is asked for again with the
// same signed action, as the app does, so nothing here can send an order twice by itself.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { keep } from './logs.mjs';
import { SITE } from './settings.mjs';
import { exchange, pause, testDoor } from './stack.mjs';

const { generatePrivateKey, privateKeyToAccount } = createRequire(new URL('../../apps/customer/package.json', import.meta.url))(
  'viem/accounts',
);
export const MARKET = 'BTC-PERP';
export const deposit = async (owner, amount) => {
  const { venue, chainId } = await exchange('/venue');
  const account = { venueId: venue.id, owner, subAccount: null };
  await exchange('/test/deposit', { account, asset: 'USDC', amount, depositRef: `${chainId}:0x${randomBytes(32).toString('hex')}:0` });
};
/** The real exchange opens an account with a leverage already set. Our simulator wants one signed first, so the wallet signs it there. */
export async function opensWithLeverage({ owner, wallet }) {
  // An exchange with a door of its own for tests speaks Hyperliquid's protocol, and opens an account as that one does.
  if (testDoor() !== '7560') return;
  const { venue } = await exchange('/venue');
  const intent = { kind: 'update_leverage', symbol: MARKET, leverageBps: 50_000, marginMode: 'isolated' };
  const prepared = await exchange('/prepare', {
    account: { venueId: venue.id, owner, subAccount: null },
    signer: { role: 'owner', address: owner },
    intent,
  });
  const { domain, types, primaryType, message } = prepared.typedData;
  const signature = await wallet.signTypedData({ domain, types, primaryType, message });
  const sent = await exchange('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } });
  if (!sent.accepted) throw new Error(`the exchange sets no leverage: ${JSON.stringify(sent).slice(0, 300)}`);
}
/** What the exchange itself has on record for a wallet. This look stands behind everybody else's, so a full minute makes it wait. */
export const onRecord = async (owner, path, more = {}) => {
  const { venue } = await exchange('/venue');
  for (let tries = 0; ; tries += 1)
    try {
      return (await exchange(path, { account: { venueId: venue.id, owner, subAccount: null }, ...more })).value;
    } catch (err) {
      if (tries >= 12 || !/weight is spent|rate limit/.test(err.message)) throw err;
      await pause(10_000);
    }
};

export async function post(to, seen = 0) {
  for (let tries = 0; tries < 120; tries += 1) {
    const mails = await (await fetch(`https://mail.intafaced.test:8443/?to=${encodeURIComponent(to)}`)).json();
    const code = mails.length > seen ? /\b(\d{6})\b/.exec(mails.at(-1).text)?.[1] : null;
    if (code) {
      keep('a code from the post box', code);
      return { code, count: mails.length };
    }
    await pause(500);
  }
  throw new Error(`no code reached ${to} within a minute`);
}

// "Being sent now" is no answer either: the app asks again then, and so does this person.
// Stopped orders are an answer: nothing was sent, and asking again changes nothing.
const uncertain = ({ status, body }) =>
  (body?.intafacedCode !== 'trade.new_orders_stopped' && status >= 500) ||
  status === 0 ||
  body?.outcome?.definite === false ||
  body?.intafacedCode === 'idempotency.in_progress';

export class Person {
  constructor(name) {
    this.email = `${name}@mail.intafaced.test`;
    this.password = `${randomBytes(12).toString('base64url')}-9a`;
    this.key = generatePrivateKey();
    this.wallet = privateKeyToAccount(this.key);
    this.owner = this.wallet.address.toLowerCase();
    this.desk = privateKeyToAccount(generatePrivateKey());
    this.orders = 0;
    this.cookies = {};
    keep('an e-mail address', this.email);
    keep('a password', this.password);
    keep('the key of a wallet', this.key.slice(2));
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
      for (const one of res.headers.getSetCookie()) {
        const [name, value] = one.split(';')[0].split(/=(.*)/);
        this.cookies[name] = `${name}=${value}`;
        if (value.length >= 16) keep(`the cookie ${name}`, value);
      }
      if (res.status === 401 && again && this.cookies.ifc_rt && !path.endsWith('auth.refresh')) {
        // Many reads at once find out together that it has run out. As in the app one of them gets the new one: used twice, it ends the sign-in.
        this.refreshing ??= this.call('POST', '/api/identity/trpc/auth.refresh', {}, false)
          .then((fresh) => void (this.token = fresh.body?.result?.data?.accessToken ?? this.token))
          .finally(() => void (this.refreshing = null));
        await this.refreshing;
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
  /** Signs what was made ready and sends it until the exchange's own yes or no is known. */
  async sign(prepared, by, patience = 120_000) {
    const t = prepared.prepared.typedData;
    const signature = await by.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const body = {
      actionKey: prepared.actionKey,
      signature: { digest: prepared.prepared.digest, signature, signedBy: by.address.toLowerCase() },
    };
    const until = Date.now() + patience;
    let held = null;
    for (;;) {
      const answer = await this.call('POST', '/api/v1/venue/submit', body);
      if (answer.body?.intafacedCode === 'idempotency.in_progress') this.held = Date.now() - (held ??= Date.now());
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
  async openWallet(amount = '10000', { pay = deposit, patience = 0 } = {}) {
    const until = Date.now() + patience;
    /** Nothing was sent where the exchange can't be asked, so whoever waits presses again. */
    const again = async (step) => {
      for (;;)
        try {
          return await step();
        } catch (err) {
          if (Date.now() > until || !/answered 503/.test(err.message)) throw err;
          await pause(2_000);
        }
    };
    const protocol = (what, input) => this.must('POST', `/api/protocol/trpc/venueWallet.${what}`, input);
    const { message, challenge } = await protocol('challenge', { address: this.wallet.address, origin: SITE });
    await protocol('open', { challenge, signature: await this.wallet.signMessage({ message }) });
    await pay(this.owner, amount);
    await opensWithLeverage(this);
    await this.sign(
      await again(() => this.must('POST', '/api/v1/venue/session/start', { owner: this.owner, agentAddress: this.desk.address })),
      this.wallet,
    );
    const { builder } = await again(() => this.must('GET', '/api/v1/venue/status'));
    const fee = builder && { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps };
    if (fee) await again(() => this.act(fee, `launch:fee:${this.owner}`));
    return this;
  }
  async byDesk(intent, actionKey) {
    const signer = { role: 'agent', address: this.desk.address.toLowerCase() };
    const body = { owner: this.owner, signer, intent, actionKey };
    const until = Date.now() + 120_000;
    let ready;
    // Making ready sends nothing: it is asked again while a service is away.
    while (uncertain((ready = await this.call('POST', '/api/v1/venue/prepare', body))) && Date.now() < until) await pause(500);
    if (ready.status !== 200)
      throw new Error(`${intent.kind} was not made ready: ${ready.status} ${JSON.stringify(ready.body).slice(0, 400)}`);
    return this.sign(ready.body, this.desk);
  }
  /** As the app moves a stop: the exchange takes one step after another until the new one stands and the old one is gone. */
  async movesStop(symbol, venueClientOrderId, triggerPrice) {
    const signer = { role: 'agent', address: this.desk.address.toLowerCase() };
    const body = { owner: this.owner, signer, symbol, venueClientOrderId, triggerPrice };
    const until = Date.now() + 120_000;
    for (;;) {
      const ready = await this.call('POST', '/api/v1/venue/protections/move', body);
      if (uncertain(ready) && Date.now() < until) {
        await pause(500);
        continue;
      }
      if (ready.status !== 200) throw new Error(`a stop was not moved: ${ready.status} ${JSON.stringify(ready.body).slice(0, 400)}`);
      if (ready.body.does === 'place') {
        this.stopNow = ready.body.prepared.venueClientOrderId;
        this.stopsNow?.push(this.stopNow);
      }
      const sent = await this.sign(ready.body, this.desk);
      if (sent.outcome?.accepted !== true || ready.body.next === 'done') return sent;
    }
  }
  /** One order of the desk's key: `{ key, outcome }`. */
  async order({ side, amount, price, waits = false, closes = false }) {
    const key = (this.lastKey = `launch:order:${this.owner}:${(this.orders += 1)}`);
    const type = waits ? { type: 'limit', timeInForce: 'GTC' } : { type: 'market', timeInForce: 'IOC' };
    const intent = {
      kind: 'place_order',
      symbol: MARKET,
      side,
      amount,
      price,
      ...type,
      reduceOnly: closes,
      clientOrderKey: key,
      builderFee: null,
    };
    return { key, outcome: (await this.byDesk(intent, key)).outcome };
  }
}
