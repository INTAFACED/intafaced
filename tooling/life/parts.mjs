// What one life with money is made of: its steps in order, each as the person or the world outside takes it. A step says what the sum has to look
// like before the next one begins, so the run waits for the money and not for a clock.
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { paydayOf } from './adds.mjs';
import {
  answered,
  cents,
  day,
  exchange,
  passAtBank,
  person,
  PORTS,
  restartBank,
  said,
  startRails,
  strangersPayIn,
  tell,
  terminal,
  tool,
  transfersRun,
  until,
} from './world.mjs';
import { freezeCard, move, payFriend, payStall, paydayNow, takeCard, toMoney } from './steps.mjs';

const otherBanks = () => {
  if (!transfersRun()) throw new Gap('this stack’s bank has its transfers closed');
};
const dollars = (n) => BigInt(Math.round(n * 1e6));
const minor = (n) => String(Math.round(n * 100));
/** Not a fault of the run: a part that isn't in this version yet. */
export class Gap extends Error {}

/**
 * A person, their bank with its pretend firms, a shop that is a person too, and a friend. Whoever is new has every dollar in the own wallet, and the app
 * shows them no Spending. So the life is that of somebody from before, whose Spending stays, and the machine's first person is the friend.
 */
export async function begin(t, kit) {
  const mine = await kit.another('laptop', 'older', { older: true });
  const me = person(mine, 'me');
  await mine.go('/home');
  await mine.go('/money');
  await until('the page asked for something as this person', async () => me.id, { seconds: 30 });
  await startRails();
  await restartBank();
  await spendingOpen(me);
  const friend = person(t, 'friend');
  await t.page.goto('/money');
  await until('the second person', async () => friend.id, { seconds: 30 });
  await spendingOpen(friend);
  // Nobody is found by their name before they say so.
  await friend.module('identity', 'write')('handle.setDiscoverable', { discoverable: true });
  const { handle } = await friend.module('identity', 'read')('handle.get');
  return { me, friend, handle, kit, life: null, ids: {}, events: [] };
}
/** Who opens an account at the partner is the beta's own tool, until the app does. One dollar from outside, since a Spending with nothing in it isn't shown. */
async function spendingOpen(p) {
  await tool('/set', { owner: p.id, custody: 'off' });
  await until('Spending is open', async () => (await tool('/standing', { owner: p.id, open: true })).status === 200, { seconds: 40 });
  await tool('/fund', { owner: p.id, fundId: 'life:first', assetId: 'USDC', amount: '1' });
}
const cardAsk = (w, is, id, much, more = {}) =>
  terminal({ is, id, card: w.ids.card, minor: minor(much), currency: 'USD', ...more }).then((r) => {
    if (r.status !== 200) throw new Error(`the card firm answered ${r.status} to ${is}: ${r.text}`);
    return r.body;
  });
const cafe = { name: 'Cafe', category: '5812', country: 'US', online: true };

/** `after`: what must hold in the sum, `s.parts` in millionths. `seconds`: how long the money may take.
 * `apart`: nothing later needs it, so a day that is bad in its second half leaves it out. */
export const LIFE = [
  {
    name: 'they win by trading',
    async run({ me, kit }) {
      await me.t.long('BTC', 6000, { stop: false });
      await kit.price('BTC', 62_000);
      await me.t.close('BTC');
    },
    after: (s) => s.came_in.won > 100_000_000n,
  },
  {
    name: 'payday offers their share',
    apart: true,
    async run(w) {
      const { me } = w;
      if (!(await me.read('payYourself.summary')).weekly) throw new Gap('the bank has no weekly payday here');
      await me.write('payYourself.setRule', { weekday: 'friday', cap: '25', earnings: 'share' });
      // The rule counts what is won from now on.
      await w.kit.price('BTC', 60_000);
      await me.t.long('BTC', 6000, { stop: false });
      await w.kit.price('BTC', 62_000);
      await me.t.close('BTC');
      await paydayNow(me);
      const { moves, rule } = await until('payday', async () => ((s) => s.moves.length && s)(await me.read('payYourself.summary')), {
        seconds: 90,
        every: 1000,
      });
      const [offer] = moves;
      if (cents(offer.amount) !== paydayOf(rule.rewardedHigh, 25))
        throw new Error(`a quarter of ${rule.rewardedHigh} and the fee isn't ${offer.amount}`);
      w.payday = offer;
    },
  },
  {
    name: 'one press, and it lands in their wallet',
    apart: true,
    seconds: 150,
    async run(w) {
      const { page } = w.me.t;
      await toMoney(w.me);
      w.landing = cents(w.payday.amount) - 1_000_000n;
      const go = page.getByRole('button', { name: `Move $${said(w.landing)} to wallet`, exact: true }).first();
      await go.click({ timeout: 30_000 });
    },
    after: (s, w) => s.parts.wallet === w.landing && s.parts['on its way'] === 0n,
  },
  {
    name: 'they take some to their wallet',
    tells: { what: 'trading to the wallet', dollars: '800.00' },
    async run({ me }) {
      await me.t.out(801);
    },
    after: (s) => s.parts.wallet >= dollars(800),
  },
  {
    name: 'and move a part of it to Spending',
    tells: { what: 'the wallet to Spending', dollars: '500.00' },
    seconds: 120,
    async run({ me }) {
      await move(me, 'Your wallet', 'Spending', '500');
    },
    // Their 1,001 from before and these.
    after: (s) => s.parts['Spending, free'] === dollars(1501),
  },
  {
    name: 'rent is set aside',
    async run({ me, ids }) {
      ids.rent ??= {
        id: randomUUID(),
        name: 'Rent',
        amount: '120',
        dueAt: `${new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z`,
      };
      await me.write('payYourself.bill', { action: 'reserve', ...ids.rent });
    },
    after: (s) => s.parts['Spending, set aside'] === dollars(120),
  },
  {
    name: 'they take a card',
    async run({ me, ids, life }) {
      const one = await takeCard(me, (ids.cardId ??= randomUUID()));
      ids.card = one.id;
      if (!life.cards.includes(one.id)) life.cards.push(one.id);
      const all = await me.read('cards.list', { limit: 50 });
      if (all.length !== 1) throw new Error(`they took one card and have ${all.length}`);
    },
  },
  {
    name: 'a shop asks their card',
    async run(w) {
      // A purchase that was refused stays refused, and the person taps again: that is a new one.
      w.ids.buy ??= `shop-${randomUUID()}`;
      const { approved } = await cardAsk(w, 'ask', w.ids.buy, 23.5, { shop: cafe });
      if (approved) return;
      w.ids.buy = null;
      throw new Error('a shop within free Spending was refused');
    },
    after: (s) => s.parts['Spending, set aside'] === dollars(143.5),
  },
  {
    name: 'the shop takes it',
    // One purchase is one line. Both times the shop gives back change that line: 23.50 less 8.50 and 2.00.
    tells: { what: 'the shop', dollars: '13.00' },
    run: (w) => cardAsk(w, 'cleared', `took-${w.ids.buy}`, 23.5, { ask: w.ids.buy, last: true }),
    after: (s) => s.parts['paid by card'] === dollars(23.5),
  },
  {
    name: 'a stall shows a QR code, and they pay it',
    tells: { what: 'the stall', dollars: '12.75' },
    async run(w) {
      const bill = { id: (w.ids.bill ??= randomUUID()), shop: 'Warung', category: '5814', minor: '1275' };
      await w.friend.write('cards.openBill', bill);
      if (day.is === 'twice') await w.me.write('cards.payBill', { ...bill, cardId: w.ids.card });
      else await payStall(w.me, bill.id);
      const paid = (p) =>
        until('the bill is paid', async () => (await p.read('cards.bill', { id: bill.id })).state === 'paid', { seconds: 40 });
      await Promise.all([paid(w.me), paid(w.friend)]);
    },
    after: (s) => s.parts['paid by card'] === dollars(36.25),
  },
  {
    name: 'the landlord gets a bank transfer',
    apart: true,
    tells: { what: 'the landlord', dollars: '100.00' },
    seconds: 90,
    async run({ me, ids }) {
      otherBanks();
      const saved = await me.write('bankPay.save', {
        id: (ids.payee ??= randomUUID()),
        name: 'Test Cottage',
        country: 'GB',
        bank: '000000',
        account: '00000001',
      });
      const quote = await me.read('bankPay.quote', { payee: saved.id, minor: '8000' });
      ids.order ??= randomUUID();
      await me.write('bankPay.schedule', {
        ...quote,
        id: ids.order,
        source: 'new',
        firstMs: String(Date.now() + 1500),
        cadence: 'once',
        times: '1',
      });
      await until(
        'it is at the landlord',
        async () => (await me.read('bankPay.orders')).find((o) => o.id === ids.order)?.stage === 'arrived',
        { seconds: 80, every: 1000 },
      );
    },
    after: (s) => s.parts['paid by the bank'] === dollars(100),
  },
  {
    name: 'another bank sends their transfer back',
    apart: true,
    tells: { what: 'what the other bank sent back', dollars: '50.00' },
    seconds: 60,
    async run({ me, ids }) {
      otherBanks();
      const at = () => me.read('bankPay.orders').then((all) => all.find((o) => o.id === ids.back)?.stage);
      if (!ids.back) {
        const saved = await me.write('bankPay.save', {
          id: randomUUID(),
          name: 'Test Return',
          country: 'GB',
          bank: '000000',
          account: '00000002',
        });
        const quote = await me.read('bankPay.quote', { payee: saved.id, minor: '4000' });
        ids.back = randomUUID();
        await me.write('bankPay.schedule', {
          ...quote,
          id: ids.back,
          source: 'new',
          firstMs: String(Date.now() + 1500),
          cadence: 'once',
          times: '1',
        });
      }
      await until('the other bank has it', async () => ['accepted', 'on_way', 'arrived', 'returned'].includes(await at()), {
        seconds: 60,
        every: 1000,
      });
      if (!ids.later) await passAtBank(4 * 864e5);
      ids.later = true;
      await until('it is back', async () => (await at()) === 'returned', { seconds: 90, every: 1000 });
    },
    after: (s) => s.parts['paid by the bank'] === dollars(100),
  },
  {
    name: 'a client pays by bank',
    tells: { what: 'the client', dollars: '75.00' },
    seconds: 60,
    async run(w) {
      otherBanks();
      if (!strangersPayIn()) throw new Gap('the stack’s own bank takes no deposit from outside the process that runs it');
      const { account, reference } = await w.me.write('bankPay.receive', {});
      w.ids.client ??= `client-${randomUUID()}`;
      const { ok } = await tell('bank', { incoming: { kind: 'deposit', ref: w.ids.client, account, cents: '7500', reference } });
      if (!ok) throw new Error('the sending bank refused');
      w.life.banked = dollars(75);
    },
    after: (s, w) => s.book.some((m) => m.key === `incoming:${w.ids.client}:credit`),
  },
  {
    name: 'a friend gets dinner money',
    tells: { what: 'the friend', dollars: '25.00' },
    run: ({ me, handle }) => payFriend(me, handle, 25, 'Dinner'),
    after: (s) => s.parts['paid from the wallet'] === dollars(25),
  },
  {
    name: 'the shop gives part of it back',
    run: (w) => cardAsk(w, 'refund', `back-${w.ids.buy}`, 8.5, { ask: w.ids.buy }),
    after: (s) => s.parts['paid by card'] === dollars(27.75),
  },
  {
    name: 'a stranger buys from their link',
    tells: { what: 'the buyer', dollars: '40.00' },
    async run(w) {
      await w.kit.room('get-paid');
      const offer = await w.me.sell('/offers', { id: (w.ids.offer ??= randomUUID()), title: 'One hour', amount: '40', kind: 'once' });
      if (!w.ids.bought) await buy(offer.code, '40');
      w.ids.bought = true;
    },
    after: (s) => s.came_in['paid to them'] === dollars(40),
  },
  {
    name: 'and gets a part of it back',
    tells: { what: 'what the buyer got back', dollars: '10.00' },
    async run(w) {
      const { me } = w;
      if (!(await me.t.page.evaluate(() => typeof window.ethereum === 'object'))) throw new Gap('no screen gives a buyer money back yet');
      const paid = (await me.sell('/morning')).came[0];
      if (paid?.amount !== '40') throw new Error('the payment by link isn’t in their morning');
      const { toSign } = await me.sell(`/payments/${paid.id}/back`, { id: (w.ids.gives ??= randomUUID()), amount: '10' });
      const signatures = [];
      for (const one of [toSign].flat()) signatures.push({ id: one.id, signature: await signs(me, one.typedData) });
      await me.sell(`/backs/${w.ids.gives}/sign`, { signatures });
    },
    after: (s, w) => !w.ids.gives || s.parts['paid from the wallet'] === dollars(35),
  },
  {
    name: 'their assistant prepares a payment, and they say yes',
    tells: { what: 'what the assistant prepared', dollars: '15.00' },
    async run(w) {
      const { me, handle } = w;
      await assistant(me, { tool: 'prepare_payment', handle, amount: '15', asset: 'USDC' });
      const { jobs } = await me.module('identity', 'read')('assistant.list');
      const [ready] = jobs.flatMap((j) => j.proposals);
      if (ready?.handle !== handle || ready.amount !== '15')
        throw new Error(`the assistant prepared something else: ${JSON.stringify(ready)}`);
      await payFriend(me, ready.handle, ready.amount, 'From my assistant');
    },
    after: (s, w) => s.parts['paid from the wallet'] === dollars(w.ids.gives ? 50 : 40),
  },
  {
    name: 'they stop everything',
    async run({ me, ids }) {
      await me.write('payYourself.setRule', { weekday: 'friday', cap: '25', earnings: 'paused' });
      await me.write('payYourself.bill', { action: 'cancel', ...ids.rent });
      if (day.is === 'twice') await me.write('cards.setStatus', { cardId: ids.card, status: 'frozen' });
      else await freezeCard(me, ids.card);
      await me.module('identity', 'write')('assistant.decide', { action: 'stop' });
    },
    after: (s) => s.parts['Spending, set aside'] === 0n,
  },
  {
    name: 'a stopped card is refused',
    async run(w) {
      const { approved } = await cardAsk(w, 'ask', `late-${randomUUID()}`, 1, { shop: cafe });
      if (approved) throw new Error('a stopped card paid');
    },
  },
  {
    name: 'what a shop gives back still arrives',
    tells: { what: 'what the shop gave back, on its own line', dollars: '10.50' },
    run: (w) => cardAsk(w, 'refund', `late-back-${w.ids.buy}`, 2, { ask: w.ids.buy }),
    after: (s) => s.parts['paid by card'] === dollars(25.75),
  },
  {
    name: 'Spending comes home',
    seconds: 60,
    async run({ me }) {
      const { body } = await tool('/standing', { owner: me.id });
      await move(me, 'Spending', 'Your wallet', body.free);
    },
    after: (s) => s.spending === 0n && s.parts['on its way'] === 0n,
  },
  {
    name: 'trading comes home',
    seconds: 60,
    async run({ me }) {
      const { withdrawable, free } = await exchange(me.address, '/account-summary');
      await toMoney(me);
      await me.t.out(Math.floor(Number(withdrawable ?? free)));
    },
    // Less than a withdrawal costs stays behind.
    after: (s) => s.parts.trading < 2_000_000n && s.parts['on its way'] === 0n,
  },
];

/** Their own wallet signs, as it does when the page asks it. */
const signs = (p, typedData) =>
  p.t.page.evaluate(
    ([me, words]) => window.ethereum.request({ method: 'eth_signTypedData_v4', params: [me, words] }),
    [p.address, JSON.stringify(typedData)],
  );

/** Somebody who knows a link and nothing else, with a key of their own. */
export async function buy(code, amount) {
  const need = createRequire(path.resolve('services/svc-get-paid/package.json'));
  const { createWalletClient, custom, defineChain } = need('viem');
  const { generatePrivateKey, privateKeyToAccount } = need('viem/accounts');
  const wallet = privateKeyToAccount(generatePrivateKey());
  const key = randomBytes(32).toString('base64url');
  const open = async (route, body) => {
    const r = await answered(`http://127.0.0.1:${PORTS.edge}/api/get-paid/v1/open${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-get-paid-key': key },
      body: JSON.stringify(body),
    });
    if (r.status !== 200) throw new Error(`a buyer was refused with ${r.status}: ${r.text.slice(0, 300)}`);
    return r.body;
  };
  await open('/practice/dollars', { wallet: wallet.address, amount });
  const id = randomUUID();
  const { toSign } = await open(`/pages/${code}/buys`, { id, wallet: wallet.address, name: '@mika' });
  const signatures = await Promise.all(
    toSign.map(async ({ id: one, typedData: { domain, types, primaryType, message } }) => {
      const { EIP712Domain: _, ...rest } = types;
      return { id: one, signature: await wallet.signTypedData({ domain, types: rest, primaryType, message }) };
    }),
  );
  await open(`/buys/${id}/sign`, { signatures });
  // Their own wallet hands it to the network, as the page has it do on practice.
  const { send } = await open(`/buys/${id}/send`, {});
  if (!send) throw new Error('the buyer has signed, and there is nothing to send');
  const request = async ({ method, params = [] }) =>
    JSON.parse((await open('/practice/network', { method, params: JSON.stringify(params) })).result);
  const nativeCurrency = { name: 'Ether', symbol: 'ETH', decimals: 18 };
  const chain = defineChain({ id: send.chainId, name: 'practice', nativeCurrency, rpcUrls: { default: { http: [] } } });
  await createWalletClient({ account: wallet, chain, transport: custom({ request }) }).sendTransaction({ to: send.to, data: send.data });
}
/** An assistant on the person's computer: it knows its own key, and the person lets that key in for an hour. */
export async function assistant(p, wish) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pairing = publicKey.export({ format: 'jwk' }).x;
  const says = p.module('identity', 'write');
  const ask = (words) => {
    const at = Date.now();
    const body = JSON.stringify(words);
    const signature = sign(null, Buffer.from(`assistant-job/v1\n${pairing}\n${at}\n${body}`), privateKey).toString('base64url');
    return says('assistant.ask', { pairing, at, body, signature });
  };
  // The file that the owner saves for it carries the secret, and the service hears only its hash.
  const secret = randomBytes(32).toString('base64url');
  const claim = createHash('sha256').update(secret).digest('base64url');
  const { invite } = await says('assistant.decide', { action: 'invite', claim });
  // It knocks with its key, and only the owner's yes to that key opens.
  await ask({ tool: 'hello', invite: invite.id, secret });
  const opened = await says('assistant.decide', {
    action: 'pair',
    pairing,
    until: new Date(Date.now() + 36e5).toISOString(),
    invite: invite.id,
  });
  if (!opened.ok) throw new Error(`the owner's yes was refused: ${opened.reason}`);
  const said = await ask(wish);
  if (!said.ok) throw new Error(`the assistant was refused: ${said.reason}`);
}
