// One group of the people of the limits rehearsal (limits.mjs), in a thread of its own. Everybody keeps a desk open that asks what a real one asked,
// as often, and as the app asks: together where that is possible, and nothing again before its last answer came. The first ones trade all the time.
import { createHash } from 'node:crypto';
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { parentPort, workerData } from 'node:worker_threads';
import { figures, worst } from './exits.mjs';
import { MARKET, Person } from './person.mjs';
import { SITE } from './settings.mjs';
import { pause } from './stack.mjs';

const { ca, desk, people, traders, tag, venueId, door } = workerData;
setDefaultCACertificates([...getCACertificates(), ca]);
const tell = (what) => parentPort.postMessage(what);

const BEAT_MS = 2_000;
/** As many as the app asks for in one question (apps/customer/src/shared/together.ts). */
const MOST_TOGETHER = 24;
const isTogether = (path) => /^\/api\/(v1\/venue|trade\/trpc)\//.test(path);
/** What somebody sees of their money, by the read it comes from. Each says itself of when it is. */
const FIGURES = { balances: 'balance', 'account-summary': 'account', positions: 'trades', 'orders/open': 'orders' };
/** Somebody looks at Home this often, which reads back what their account did before. */
const HOME_EVERY_MS = 300_000;
const BUSY_TRADES = 9_000;
/** Somebody who can't connect presses again for so long. */
const PATIENCE_MS = 300_000;
/** A whole round of a trader: in with a stop, a nearer one and the old one gone, an order that waits, taken back, and out again. */
const ROUND_MS = workerData.roundMs;

/** The exchange's own name of an order (`venueClientOrderId` in packages/venue-contracts). */
export const orderName = (key) => `0x${createHash('sha256').update(`${venueId}\0${key}`).digest('hex').slice(0, 32)}`;
const TICK = '0.1';

let refusals = new Map();
/** At the end nobody presses any more, and whatever is under way gets its answer before it is compared with the exchange. */
let isOver = false;
let pressing = 0;
const count = (words) => refusals.set(words, (refusals.get(words) ?? 0) + 1);

class Somebody extends Person {
  constructor(name, i) {
    super(name);
    this.i = i;
    /** Of when each figure on their screen is. */
    this.of = {};
    this.worst = {};
    /** How long after they came something of it was still missing. */
    this.empty = 0;
    this.old = 0;
    this.looks = 0;
    this.noes = [];
    /** What the reads of their money answered last, for whoever has to find out why it is old. */
    this.heard = [];
  }
  async call(method, path, body, again) {
    const answer = await super.call(method, path, body, again);
    if (method === 'POST' && answer.status !== 200 && /(venue\/(prepare|submit)|protections\/move)$/.test(path))
      this.noes.push(`${answer.status} ${answer.body?.intafacedCode ?? answer.body?.code ?? ''} at ${path.split('/').at(-1)}`.trim());
    return answer;
  }
  mine(text) {
    return text.replaceAll(desk.owner, this.owner).replaceAll(desk.owner.toLowerCase(), this.owner);
  }
  hear(path, status, body) {
    const what = path.split('?')[0].replace('/api/v1/venue/', '');
    const figure = FIGURES[what];
    const no = status === 200 ? null : `${status} ${body?.intafacedCode ?? body?.code ?? ''}`.trim();
    const now = Date.now();
    if (figure && what !== 'orders/open')
      this.heard = [
        ...this.heard.slice(-11),
        `${((now - this.cameAt) / 1000).toFixed(0)} s ${what} ${no ?? `of ${((now - Date.parse(body?.asOf)) / 1000).toFixed(0)} s ago`}`,
      ];
    if (no !== null) return count(`${no} ${what}`);
    if (figure && body?.asOf) this.of[figure] = Math.max(this.of[figure] ?? 0, Date.parse(body.asOf));
  }
  async alone(path) {
    const { status, body } = await this.call('GET', path);
    this.hear(path, status, body);
  }
  /** One part that takes longer than a second comes back empty, and the page then asks for it alone. */
  async together(paths, done = () => {}) {
    const ask = new URLSearchParams(paths.map((path) => ['ask', path]));
    const { status, body } = await this.call('GET', `/api/v1/together?${ask}`);
    await Promise.all(
      paths.map(async (path, i) => {
        const one = status === 200 ? body.answers[i] : null;
        if (one) this.hear(path, one.status, one.body);
        else await this.alone(path);
        done(path);
      }),
    );
  }
  askAll(paths, done) {
    const some = paths.filter(isTogether);
    for (let i = 0; i < some.length; i += MOST_TOGETHER) void this.together(some.slice(i, i + MOST_TOGETHER), done);
    for (const path of paths.filter((one) => !isTogether(one))) void this.alone(path).then(() => done?.(path));
  }
  async keepDeskOpen() {
    for (const path of desk.streams) void this.follow(this.mine(path));
    for (const { url, sent } of desk.sockets) {
      const socket = new WebSocket(this.mine(url), { headers: { origin: SITE } });
      socket.onopen = () => sent.forEach((words) => socket.send(this.mine(words)));
      socket.onerror = () => count('a socket was lost');
    }
    const parts = desk.parts.map(({ path, everyMs }) => ({
      path: this.mine(path),
      everyMs,
      at: Date.now() + Math.random() * everyMs,
      busy: false,
    }));
    await pause(Math.random() * BEAT_MS);
    for (;;) {
      const due = parts.filter((part) => !part.busy && part.at <= Date.now() + BEAT_MS / 2);
      for (const part of due) Object.assign(part, { busy: true, at: Date.now() + part.everyMs });
      const byPath = new Map(due.map((part) => [part.path, part]));
      this.askAll([...byPath.keys()], (path) => (byPath.get(path).busy = false));
      await pause(BEAT_MS);
    }
  }
  async follow(path) {
    for (;;) {
      try {
        const res = await fetch(`${SITE}${path}`, { headers: { origin: SITE, authorization: `Bearer ${this.token}` } });
        for await (const piece of res.body) void piece;
      } catch {}
      await pause(BEAT_MS);
    }
  }
  async looksAtHome() {
    await pause(Math.random() * HOME_EVERY_MS);
    for (;;) {
      this.askAll(desk.atHome.map((path) => this.mine(path)));
      await pause(HOME_EVERY_MS);
    }
  }
  /** Once a second: how old is what stands on this screen? */
  async watchTheClock() {
    for (;;) {
      const now = Date.now();
      this.looks += 1;
      // A figure that never came is not an old one: the page has nothing to show, and says so.
      const none = Object.values(FIGURES).some((figure) => this.of[figure] === undefined);
      if (none) this.empty = now - this.cameAt;
      const ages = Object.values(FIGURES).map((figure) => [figure, now - (this.of[figure] ?? now)]);
      for (const [figure, age] of ages) this.worst[figure] = Math.max(this.worst[figure] ?? 0, age);
      if (Math.max(...ages.map(([, age]) => age)) > 10_000) this.old += 1;
      const money = Math.max(...ages.map(([figure, age]) => (figure === 'orders' ? 0 : age)));
      if (money > 10_000 && money > (this.oldest?.ms ?? 0)) this.oldest = { ms: money, heard: this.heard };
      await pause(1_000);
    }
  }

  async press(what, intent, key) {
    while (isOver) await pause(60_000);
    pressing += 1;
    return await this.presses(what, intent, key).finally(() => (pressing -= 1));
  }
  async presses(what, intent, key) {
    this.noes = [];
    this.stopNow = null;
    this.stopsNow = [];
    const from = Date.now();
    const sends = intent.moves ? this.movesStop(MARKET, orderName(intent.moves), intent.to) : this.byDesk(intent, key);
    const said = await sends.catch((err) => ({ lost: err.message.slice(0, 300) }));
    const ok = said.outcome?.accepted === true;
    const keys = { place_orders: intent.orders?.map((one) => one.clientOrderKey), place_order: [key] }[intent.kind] ?? [];
    const names = [...keys.map(orderName), ...this.stopsNow];
    const why = ok ? null : (said.lost ?? JSON.stringify(said.outcome?.refusal ?? said.outcome).slice(0, 300));
    tell({ pressed: what, from, ms: Date.now() - from, ok, noes: this.noes, why, owner: this.owner, orders: names });
    // Recorded at a way in. Only there the app asks the exchange once more for the leverage the order goes out by.
    const asked = what === 'order' ? desk.afterPress : desk.afterPress.filter((path) => !/[?&]fresh=1/.test(path));
    this.askAll(asked.map((path) => this.mine(path)));
    return ok;
  }
  async near() {
    const { asks, bids } = (await this.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value;
    return (Number(asks[0].price) + Number(bids[0].price)) / 2;
  }
  async steps() {
    const key = `launch:limits:${this.owner}:${(this.orders += 1)}`;
    const near = await this.near();
    const amount = '0.001';
    const market = { kind: 'place_order', symbol: MARKET, amount, type: 'market', timeInForce: 'IOC', builderFee: null };
    const limit = { ...market, side: 'buy', type: 'limit', timeInForce: 'GTC', price: figures(near * 0.8), reduceOnly: false };
    const entry = { ...market, side: 'buy', price: figures(near * 1.03), reduceOnly: false, clientOrderKey: `${key}:entry` };
    const [far, close] = [figures(near * 0.95), figures(near * 0.96)];
    const stop = {
      ...market,
      side: 'sell',
      price: worst('sell', far, TICK),
      reduceOnly: true,
      clientOrderKey: `${key}:stop_loss`,
      parentClientOrderKey: `${key}:entry`,
      trigger: { price: far, source: 'mark', role: 'stop_loss' },
    };
    return [
      ['order', { kind: 'place_orders', actionKey: key, orders: [entry, stop] }, key],
      ['stop', { moves: stop.clientOrderKey, to: close }, key],
      ['order', { ...limit, clientOrderKey: `${key}:waits` }, `${key}:waits`],
      ['cancel', { kind: 'cancel_order', symbol: MARKET, clientOrderKey: `${key}:waits` }, `${key}:taken-back`],
      ['close', { ...market, side: 'sell', price: figures(near * 0.95), reduceOnly: true, clientOrderKey: `${key}:out` }, `${key}:out`],
    ];
  }
  async round() {
    const steps = await this.steps();
    for (const [what, intent, of] of steps) {
      const from = Date.now();
      const ok = await this.press(what, intent, of);
      if (ok && what === 'close') await this.sweeps(of);
      await pause(Math.max(500, ROUND_MS / steps.length - (Date.now() - from)));
      // Who isn't in has nothing to move or to close.
      if (!ok && intent.kind === 'place_orders') return;
      if (intent.kind === 'place_orders') this.stands = orderName(steps[1][1].moves);
      if (what === 'stop' && this.stopNow) this.stands = this.stopNow;
    }
  }
  /** What a close leaves behind goes with it, as in the app: at this exchange a stop outlives its trade. */
  async sweeps(key) {
    await this.press('cancel', { kind: 'cancel_orders', orders: [{ symbol: MARKET, venueClientOrderId: this.stands }] }, `${key}:left`);
  }
  /** In with a stop, and from then on they only look: what they have moves with every price. */
  async holds() {
    for (let tries = 0; tries < 5; tries += 1) {
      const [enter] = await this.steps();
      if (await this.press(...enter)) return;
      await pause(ROUND_MS);
    }
  }
  async trades() {
    await pause(Math.random() * ROUND_MS);
    for (;;) await this.round().catch((err) => (count(`a round ended: ${err.message.slice(0, 120)}`), pause(2_000)));
  }
}

const here = [];
/** Paid through the door of the test, so that it costs this machine nothing. */
const pay = (many) => async (owner, amount) => {
  const body = JSON.stringify({ account: { owner }, amount, past: many });
  const res = await fetch(`${door}/test/deposit`, { method: 'POST', body });
  if (!res.ok) throw new Error(`no deposit: ${await res.text()}`);
};
async function come(i) {
  const person = new Somebody(`limits${tag}x${i}`, i);
  await person.signUp();
  const from = Date.now();
  // One of them comes with the past of somebody who trades for a living.
  await person.openWallet('10000', { pay: pay(i === people - 1 ? BUSY_TRADES : 200), patience: PATIENCE_MS });
  tell({ gotIn: Date.now() - from });
  person.cameAt = Date.now();
  here.push(person);
  void person.keepDeskOpen();
  void person.looksAtHome();
  void person.watchTheClock();
  if (i < traders) void person.trades();
  // Every other one of the rest has a trade open.
  else if (i % 2 === 0) void person.holds().catch((err) => count(`nobody got in: ${err.message.slice(0, 120)}`));
}
parentPort.on('message', async (ask) => {
  if (ask === 'stop') {
    isOver = true;
    while (pressing > 0) await pause(200);
    return tell({ stopped: true });
  }
  if (ask === 'new')
    return tell({ isNew: here.filter(({ of }) => Object.values(FIGURES).some((figure) => of[figure] === undefined)).length });
  if (ask === 'report')
    tell({
      report: {
        people: here.map(({ worst, old, looks, empty }) => ({ worst, old, looks, empty })),
        oldest: here
          .filter(({ oldest }) => oldest)
          .sort((a, b) => b.oldest.ms - a.oldest.ms)
          .slice(0, 2)
          .map(({ i, oldest, cameAt }) => ({
            ...oldest,
            who: i < traders ? 'trades' : i % 2 === 0 ? 'holds' : 'looks',
            hereMs: Date.now() - cameAt,
          })),
        refusals: Object.fromEntries(refusals),
      },
    });
  refusals = new Map();
  for (const person of here) Object.assign(person, { worst: {}, old: 0, looks: 0, oldest: null, empty: 0 });
});
const coming = [];
for (let i = 0; i < people; i += 1) {
  coming.push(come(i).catch((err) => tell({ stayedOut: err.message.slice(0, 200) })));
  await pause(workerData.comesEveryMs);
}
await Promise.all(coming);
tell({ here: true });
