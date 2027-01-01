// The hundred people of the whole day, in a thread of their own so that nothing that happens to the machine holds them up. Who they are, what they
// want and when they come follows from the seed. What each asked, was told and waited goes back to the day (day.mjs).
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { parentPort, workerData } from 'node:worker_threads';
import { totpNow } from '../scripts/local-founder-seed.mjs';
import { Person } from './person.mjs';
import { SITE } from './settings.mjs';
import { pause } from './stack.mjs';
import { venueBound } from '../../packages/contracts/src/venue-price.ts';
import { decimal, record, units } from './day-there.mjs';

const { ca, people: many, seed, minutes, invite } = workerData;
setDefaultCACertificates([...getCACertificates(), ca]);
const tell = (what) => parentPort.postMessage(what);

/** The same numbers for the same seed, so that a day can be played again. */
export function dice(from) {
  let state = from >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
/** A price as the exchange takes it: five figures. */
const figures = (price) => String(Number(Number(price).toPrecision(5)));
const SIZE_DECIMALS = { 'BTC-PERP': 5, 'ETH-PERP': 4 };
const TICK = { 'BTC-PERP': '0.1', 'ETH-PERP': '0.1' };
/** The worst price an exit may fetch, as the review shows it: a tenth past its trigger (TRADE_CLOSE_SLIPPAGE_BPS in the TEST values), by the app's own rule. */
const worst = (side, trigger, tick) =>
  venueBound(side, { moved: decimal((units(trigger) * (side === 'sell' ? 9n : 11n)) / 10n), reference: trigger, tick });
const LONGEST = 600_000;

class Customer extends Person {
  /** A sign-in from before the machine was lost may be unknown to the one that came back. Then they sign in again, as anybody would. */
  async call(method, path, body, again = true) {
    const answer = await super.call(method, path, body, again);
    if (answer.status !== 401 || !again || !this.token || path.includes('/auth.')) return answer;
    await this.signIn().catch(() => {});
    return super.call(method, path, body, false);
  }
  sign(prepared, by, patience = LONGEST) {
    return super.sign(prepared, by, patience);
  }
  async openDesk() {
    await this.sign(
      await this.must('POST', '/api/v1/venue/session/start', { owner: this.owner, agentAddress: this.desk.address }),
      this.wallet,
    );
  }
  /** Through the leader's link: what it costs is read, signed once at the exchange, and agreed to. */
  async join(code) {
    const protocol = (what, input) => this.must('POST', `/api/protocol/trpc/venueWallet.${what}`, input);
    const { message, challenge } = await protocol('challenge', { address: this.wallet.address, origin: SITE });
    await protocol('open', { challenge, signature: await this.wallet.signMessage({ message }) });
    const { invite: group } = await this.must('GET', `/api/v1/groups/invites/${code}`);
    if (!group) throw new Error("the leader's link leads to no group");
    await this.openDesk();
    const { builder } = await this.must('GET', '/api/v1/venue/status');
    await this.act({ kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: group.cost.mostBps }, `launch:fee:${this.owner}`);
    const { version, cost } = group;
    const joined = await this.must('POST', '/api/v1/groups/mine', { owner: this.owner, code, version, cost });
    if (joined.group?.code !== code) throw new Error('joined, and the answer names another group');
  }
  async mark(symbol) {
    const { asks, bids } = (await this.must('GET', `/api/v1/venue/public-book?symbol=${symbol}`)).value;
    return (Number(asks[0].price) + Number(bids[0].price)) / 2;
  }
  /** One press. Goes back to the day with what was asked and what was heard. */
  async press(what, intent, key) {
    const from = Date.now();
    this.held = 0;
    const said = await this.byDesk(intent, key)
      .then(({ outcome }) => ({ outcome }))
      .catch((err) => ({ lost: err.message, sent: !/was not made ready/.test(err.message) }));
    tell({ asked: what, owner: this.owner, key, from, ms: Date.now() - from, held: this.held, ...said });
    return said;
  }
  async enter(plan) {
    const { symbol, side, notional, stop, trail, targets = [], leverage } = plan;
    await this.byDesk(
      { kind: 'update_leverage', symbol, leverageBps: leverage * 10_000, marginMode: 'isolated' },
      `launch:leverage:${this.owner}:${symbol}`,
    );
    const near = await this.mark(symbol);
    const way = side === 'buy' ? 1 : -1;
    const amount = (notional / near).toFixed(SIZE_DECIMALS[symbol]);
    const key = `launch:day:${this.owner}:${(this.orders += 1)}`;
    const base = { kind: 'place_order', symbol, type: 'market', timeInForce: 'IOC' };
    const entry = { ...base, side, amount, price: figures(near * (1 + way * 0.03)), reduceOnly: false, builderFee: null };
    const exits = [];
    const leave = (role, name, at, size, more = {}) =>
      exits.push({
        ...base,
        side: side === 'buy' ? 'sell' : 'buy',
        amount: size,
        price: worst(side === 'buy' ? 'sell' : 'buy', figures(at), TICK[symbol]),
        reduceOnly: true,
        builderFee: null,
        clientOrderKey: `${key}:${name}`,
        parentClientOrderKey: `${key}:entry`,
        trigger: { price: figures(at), source: 'mark', role, ...more },
      });
    if (stop) leave('stop_loss', 'stop_loss', near * (1 - way * stop), amount);
    if (trail)
      leave('stop_loss', 'stop_loss', near * (1 - way * trail), amount, { trail: { by: 'percent', retracement: String(trail * 100) } });
    targets.forEach(({ away, part }, i) =>
      leave(
        'take_profit',
        i === 0 ? 'take_profit' : `t${i + 1}:take_profit`,
        near * (1 + way * away),
        (Number(amount) * part).toFixed(SIZE_DECIMALS[symbol]),
      ),
    );
    const intent = exits.length
      ? { kind: 'place_orders', actionKey: key, orders: [{ ...entry, clientOrderKey: `${key}:entry` }, ...exits] }
      : { ...entry, clientOrderKey: key };
    const said = await this.press('enter', intent, key);
    tell({
      trade: {
        owner: this.owner,
        key,
        symbol,
        side,
        amount,
        near,
        stop,
        trail,
        exits: exits.map(({ clientOrderKey, trigger, amount }) => ({ key: clientOrderKey, ...trigger, amount })),
      },
      accepted: said.outcome?.accepted === true,
      why: said.lost ?? said.outcome?.refusal ?? null,
    });
    return said.outcome?.accepted ? { key, amount, symbol, side } : null;
  }
  async close({ symbol, side, amount }) {
    const key = `launch:close:${this.owner}:${(this.orders += 1)}`;
    const near = await this.mark(symbol);
    const way = side === 'buy' ? 1 : -1;
    return this.press(
      'close',
      {
        kind: 'place_order',
        symbol,
        side: side === 'buy' ? 'sell' : 'buy',
        amount,
        price: figures(near * (1 - way * 0.05)),
        type: 'market',
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: key,
        builderFee: null,
      },
      key,
    );
  }
  /** A small order that waits far below the market. */
  async wait(symbol = 'BTC-PERP') {
    const near = await this.mark(symbol);
    const key = `launch:wait:${this.owner}:${(this.orders += 1)}`;
    const order = { kind: 'place_order', symbol, side: 'buy', amount: '0.0002', price: figures(near * 0.8), type: 'limit' };
    return this.press('wait', { ...order, timeInForce: 'GTC', reduceOnly: false, clientOrderKey: key, builderFee: null }, key);
  }
  /** An order spread over time, with a stop that grows with it. Our own key at the exchange sends the pieces, so that is allowed first. */
  async spread({ symbol, side, notional, stop, over, leverage }) {
    await this.byDesk(
      { kind: 'update_leverage', symbol, leverageBps: leverage * 10_000, marginMode: 'isolated' },
      `launch:leverage:${this.owner}:${symbol}`,
    );
    await this.sign(await this.must('POST', '/api/v1/venue/protection-agent/prepare', { owner: this.owner }), this.wallet);
    const near = await this.mark(symbol);
    const ask = {
      owner: this.owner,
      symbol,
      side,
      totalQty: (notional / near).toFixed(SIZE_DECIMALS[symbol]),
      stop: figures(near * (1 - (side === 'buy' ? 1 : -1) * stop)),
      minutes: over,
      vary: false,
      slipBps: 300,
      clientAlgoId: `spread-${this.owner.slice(2, 14)}`,
    };
    const { id } = await this.must('POST', '/api/trade/trpc/spread.start', ask);
    tell({ spread: { owner: this.owner, id, ...ask, at: Date.now() } });
  }
  async addAuthenticator() {
    const identity = (what, input) => this.must('POST', `/api/identity/trpc/${what}`, input);
    this.authenticator = (await identity('totp.enrol', {})).secret;
    await identity('totp.confirm', { secret: this.authenticator, code: totpNow(this.authenticator) });
    await pause((Math.floor(Date.now() / 30_000) + 1) * 30_000 + 500 - Date.now()); // a code works once
  }
  /** Money out to their own wallet, confirmed with a code from their authenticator. */
  async takeOut(amount) {
    const key = `launch:out:${this.owner}:${(this.orders += 1)}`;
    const identity = (what, input) => this.must('POST', `/api/identity/trpc/${what}`, input);
    const fields = { withdrawalKey: key, owner: this.owner, subAccount: '', asset: 'USDC', amount, destination: this.owner };
    const confirmed = async () => {
      const { challengeId } = await identity('stepUp.begin', {
        scope: 'trade.step_up.venue.withdraw',
        purpose: 'venue.withdraw',
        target: key,
        amount,
        fields,
      });
      const { stepUpApprovalId } = await identity('stepUp.complete', { challengeId, totpCode: totpNow(this.authenticator) });
      return this.must('POST', '/api/v1/venue/prepare', {
        owner: this.owner,
        signer: { role: 'owner', address: this.owner },
        intent: { kind: 'withdraw', asset: 'USDC', amount, destination: this.owner, withdrawalKey: key },
        actionKey: key,
        stepUpApprovalId,
      });
    };
    // A sign-in that changed in between is asked to confirm once more, as the app does. Nothing was sent by then.
    const prepared = await confirmed().catch(async (err) => {
      if (!err.message.includes('step_up_required')) throw err;
      tell({ again: this.owner });
      await pause((Math.floor(Date.now() / 30_000) + 1) * 30_000 + 500 - Date.now());
      return confirmed();
    });
    const from = Date.now();
    const { outcome } = await this.sign(prepared, this.wallet, LONGEST);
    tell({
      out: { owner: this.owner, key, amount, accepted: outcome.accepted === true, why: outcome.refusal ?? null },
      ms: Date.now() - from,
    });
  }
}

/** Who comes: `{ kind, at, plan }`, in the order in which they come. */
export function crowd(from, count, window) {
  const roll = dice(from);
  const between = (low, high) => low + roll() * (high - low);
  const parts = { looks: 0.18, stop: 0.34, trail: 0.12, targets: 0.12, spread: 0.08, busy: 0.06, out: 0.06, bare: 0.04 };
  const kinds = [];
  let share = 0;
  for (const [kind, part] of Object.entries(parts)) {
    share += part;
    while (kinds.length < Math.round(share * count)) kinds.push(kind);
  }
  for (let i = kinds.length - 1; i > 0; i -= 1) {
    const j = Math.floor(roll() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  return kinds.map((kind, i) => {
    const plan = {
      symbol: roll() < 0.65 ? 'BTC-PERP' : 'ETH-PERP',
      side: roll() < 0.75 ? 'buy' : 'sell',
      notional: Math.round(between(300, 9_000)),
      leverage: 2 + Math.floor(roll() * 7),
    };
    const stop = Math.round(between(0.006, 0.05) * 1e4) / 1e4;
    if (kind === 'trail') plan.trail = Math.round(between(0.008, 0.04) * 1e3) / 1e3;
    else if (!['looks', 'bare'].includes(kind)) plan.stop = stop;
    if (kind === 'targets')
      plan.targets = [
        { away: Math.round(stop * 0.5 * 1e4) / 1e4, part: 0.3 },
        { away: stop, part: 0.3 },
        { away: stop * 2, part: 0.3 },
      ];
    // Each piece of a spread order has to be worth ten dollars, and goes out every half minute.
    if (kind === 'spread') Object.assign(plan, { over: 5 + Math.floor(roll() * 15), notional: 1_500 + plan.notional });
    // As the app sends it: 260, never 260.00. The confirmation is for that very text.
    return {
      n: i,
      kind,
      plan,
      at: roll() * window,
      cash: between(50, 2_000)
        .toFixed(2)
        .replace(/\.?0+$/, ''),
    };
  });
}

const here = [];
let going = true;
let pressing = true;
const handle = { stop: () => (going = false), enough: () => (pressing = false) };
/** Whoever only looked until now presses one order after another, so that somebody is in the middle of one whatever happens next. */
async function press() {
  await Promise.all(
    here
      .filter((one) => one.kind === 'looks')
      .map(async (person, i) => {
        await pause(i * 40);
        while (pressing)
          await person.wait().catch((err) => {
            tell({ trouble: err.message, owner: person.owner });
            return pause(500);
          });
      }),
  );
}
async function live({ n, kind, plan, at, cash }) {
  await pause(at);
  const person = new Customer(`day${seed}x${n}`);
  Object.assign(person, { kind, plan, cash });
  const from = Date.now();
  await person.signUp();
  await person.join(invite);
  here.push(person);
  tell({ came: { owner: person.owner, email: person.email, kind, ms: Date.now() - from } });
  if (kind === 'looks') {
    for (const path of [
      'tickers',
      'public-trades?symbol=BTC-PERP',
      'funding-history?symbol=BTC-PERP',
      'fees',
      `positions?owner=${person.owner}`,
    ])
      await person.call('GET', `/api/v1/venue/${path}`);
    return;
  }
  if (kind === 'spread') return person.spread(plan);
  if (kind === 'out') await person.addAuthenticator();
  const open = await person.enter(plan);
  if (kind === 'out' && n % 2 === 0) await person.takeOut(cash);
  if (kind !== 'busy') return;
  // In and out again all day, with a stop each time, also while things break.
  // Whoever gets no answer stays, and presses again the next time.
  const or = (before) => (err) => (tell({ trouble: err.message, owner: person.owner }), before);
  for (let held = open; going;) {
    await pause(15_000);
    if (!going) break;
    if (held) await person.close(held).catch(or());
    // Their stop may have been faster. What they hold is what their screen says.
    const { status, body } = await person.call('GET', `/api/v1/venue/positions?owner=${person.owner}`);
    if (status === 200 && !(body.value ?? body).some((one) => one.symbol === plan.symbol)) held = null;
    await pause(5_000);
    if (going && !held) held = await person.enter(plan).catch(or(null));
  }
}

/** Everything a person's screen is made of, asked as the app asks it. */
async function screens() {
  const read = {};
  for (const person of here) {
    const get = async (path) => {
      const { status, body } = await person.call('GET', `/api/v1/venue/${path}${path.includes('?') ? '&' : '?'}owner=${person.owner}`);
      return status === 200 ? (body.value ?? body) : { refused: status, body: JSON.stringify(body).slice(0, 200) };
    };
    const [positions, open, summary] = await Promise.all(['positions', 'orders/open', 'account-summary'].map(get));
    // The history comes in pages, newest first, and a person can turn all of them.
    let history = [];
    for (let before = ''; before !== null;) {
      const page = await get(`orders/history?limit=100${before && `&before=${before}`}`);
      if (!page.orders) {
        history = page;
        break;
      }
      history.push(...page.orders);
      before = page.next ?? null;
    }
    read[person.owner] = { positions, open, summary, history };
  }
  return read;
}
/** Everybody tries to read what belongs to the next one, and to trade and take money there. */
async function strangers() {
  const got = [];
  for (const [i, person] of here.entries()) {
    const other = here[(i + 1) % here.length];
    for (const path of ['positions', 'orders/open', 'fills', 'account-summary', 'orders/history', 'withdrawals', 'deposits']) {
      const { status, body } = await person.call('GET', `/api/v1/venue/${path}?owner=${other.owner}`);
      if (status === 200) got.push({ path, said: JSON.stringify(body).slice(0, 200) });
    }
    const group = await person.call('GET', `/api/v1/groups/mine?owner=${other.owner}`);
    if (group.status === 200) got.push({ path: 'groups/mine', said: JSON.stringify(group.body).slice(0, 200) });
    const intent = { kind: 'withdraw', asset: 'USDC', amount: '10', destination: person.owner, withdrawalKey: `launch:theft:${i}` };
    const signer = { role: 'owner', address: other.owner };
    const taken = await person.call('POST', '/api/v1/venue/prepare', {
      owner: other.owner,
      signer,
      intent,
      actionKey: intent.withdrawalKey,
    });
    if (taken.status === 200) got.push({ path: 'prepare a withdrawal', said: JSON.stringify(taken.body).slice(0, 200) });
  }
  return { asked: here.length * 9, got };
}
/** Whoever wants their money after the crash, as far as it is free. */
async function cash() {
  for (const person of here.filter((one) => one.kind === 'out' && one.orders === 1)) {
    await person.takeOut(person.cash).catch((err) => tell({ trouble: `money out: ${err.message}`, owner: person.owner }));
  }
}
/** The busy ones close what they still hold, so that the day ends with what the crash left. */
async function home() {
  for (const person of here.filter((one) => one.kind === 'busy'))
    for (const { symbol, side, size } of await record(person.owner, '/positions'))
      await person.close({ symbol, side: side === 'long' ? 'buy' : 'sell', amount: size });
}
const asks = { press, screens, strangers, cash, home };
parentPort.on('message', async (ask) => {
  if (handle[ask]) return handle[ask]();
  if (ask === 'end') return parentPort.close();
  tell({ answer: ask, said: await asks[ask]().catch((err) => ({ failed: err.message })) });
});

const who = crowd(seed, many, minutes * 60_000);
await Promise.all(who.map((one) => live(one).catch((err) => tell({ trouble: err.message, kind: one.kind, n: one.n }))));
tell({ over: true });
