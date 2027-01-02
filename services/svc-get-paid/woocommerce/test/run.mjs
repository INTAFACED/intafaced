// Tries the plugin in a real WordPress with the real WooCommerce, against a stand-in for INTAFACED's side. `node run.mjs` runs every check.
//   --quick         kills at every sixth change instead of at every one
//   --only=<names>  only these groups, with commas between them: settings, buying, messages, killed, states, cancelling, healing, removing
//   --break=lock | transaction | version | signature   takes that protection out of the shop's copy: the checks must then fail
import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deliver, startOffice, WALLET } from './office.mjs';
import * as s from './shop.mjs';

const has = (name) => process.argv.includes(`--${name}`);
const value = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const started = Date.now();
const say = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s  ${text}`);

const breaks = {
  lock: ['store.php', (text) => text.replace("'SELECT GET_LOCK(%s, %d)'", "'SELECT 1 OR %s OR %d'")],
  transaction: [
    'store.php',
    (text) =>
      text
        .replace("wc_transaction_query( 'start', true );", '')
        .replace("'SET autocommit = 0'", "'SELECT 1'")
        .replace('$whole = false !==', '$whole = true || false !=='),
  ],
  version: ['orders.php', (text) => text.replaceAll("$known['version'] ) {", '-1 ) {')],
  signature: ['hooks.php', (text) => text.replace('return $good ? true', 'return true ? true')],
};
const broken = value('break');
if (broken && !breaks[broken]) throw new Error(`--break is one of ${Object.keys(breaks).join(', ')}`);
if (broken) {
  const text = await readFile(new URL(`../intafaced-for-woocommerce/includes/${breaks[broken][0]}`, import.meta.url), 'utf8');
  assert.notEqual(breaks[broken][1](text), text, 'nothing was broken');
}
const change = broken && ((file, text) => (file === breaks[broken][0] ? breaks[broken][1](text) : text));

const shop = await s.startShop({ change });
let office;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await shop.stop();
    process.exit(130);
  });

let passed = 0;
const failed = [];
const groups = [];
const group = (name, work) => groups.push({ name, work });
async function check(name, work) {
  try {
    await work();
    passed += 1;
    say(`ok    ${name}`);
  } catch (err) {
    failed.push(name);
    say(`FAIL  ${name}\n        ${String(err.message).replace(/\n+/g, '\n        ').slice(0, 1_500)}`);
  }
}

const connect = (given = {}) => s.configureGateway(shop, { address: office.url, wallet: WALLET, key: office.key, ...given });
const read = (o) => s.readOrder(shop, o.orderId);
const tell = (o, options) => deliver(office.message(o.id, options));
const notes = (order, text) => order.notes.filter((n) => n.includes(text)).length;
let mug;

/** Bought through the block checkout, and sent on to pay. */
async function buy(product = mug) {
  const order = await s.placeBlockOrder(shop, product);
  assert.equal(order.status, 200, order.error);
  return { ...order, id: office.at(order.redirect).order };
}
async function buyAndPay() {
  const o = await buy();
  office.pay(o.id);
  assert.deepEqual(await tell(o), { status: 200, result: 'applied' });
  return o;
}
/** What may never happen twice, counted in WooCommerce. */
const effects = async (o) => {
  const { status, paymentComplete, refunds, notes: all, stockReduced } = await read(o);
  return { status, paymentComplete, refunds, notes: all.length, stockReduced, stock: await s.readStock(shop, mug) };
};
const trap = (where, at, options = {}) =>
  writeFile(join(shop.folder, 'trap.json'), JSON.stringify({ where, at, nth: 1, how: 'kill', match: '', ...options }));
const armed = () =>
  access(join(shop.folder, 'trap.json')).then(
    () => true,
    () => false,
  );
const MESSAGE = 'intafaced/v1/message';

group('settings', async () => {
  await check('says plainly that a wrong key does not work, and refuses an address without https and a wallet that is none', async () => {
    assert.match((await connect({ key: 'gpk_wrong' })).messages.join(), /Not connected: This key opens no shop/);
    assert.match((await connect({ address: 'http://office.example' })).messages.join(), /must start with https/);
    assert.match((await connect({ wallet: '0x12' })).messages.join(), /42 characters/);
  });
  await check('does not send the saved key to a new address', async () => {
    await connect();
    const elsewhere = await startOffice();
    const moved = await connect({ address: elsewhere.url, key: '' });
    await elsewhere.stop();
    assert.equal(elsewhere.calls.length, 0);
    assert.match(moved.messages.join(), /Not connected yet/);
  });
  await check('connects, and never shows the key again', async () => {
    const { messages, html } = await connect();
    assert.match(messages.join(), /Connected\./);
    const again = await connect({ key: '' });
    assert.match(again.messages.join(), /Connected\./);
    const settings = JSON.stringify(await shop.inside('get_option', { name: 'woocommerce_intafaced_settings' }));
    for (const text of [html, again.html, settings]) assert.ok(!text.includes(office.key));
    assert.equal((await shop.inside('scheduled')).yes, true);
  });
});

group('buying', async () => {
  await check('block checkout from the cart to a paid order, once', async () => {
    const before = await s.readStock(shop, mug);
    const o = await buy();
    let order = await read(o);
    assert.deepEqual([order.status, order.paid, order.stockReduced], ['pending', false, false]);
    assert.equal(office.view(o.id).amount, '19.9');
    office.pay(o.id);
    assert.deepEqual(await tell(o), { status: 200, result: 'applied' });
    order = await read(o);
    assert.deepEqual(
      [order.status, order.paid, order.paymentComplete, order.transactionId],
      ['processing', true, 1, office.view(o.id).transaction],
    );
    assert.equal(await s.readStock(shop, mug), before - 1);
  });
  await check('classic checkout', async () => {
    const o = await s.placeClassicOrder(shop, mug);
    assert.equal(o.result, 'success', o.error);
    // Before a large payment the page asks for these. They come from the shop's own settings.
    assert.ok(o.page.includes(`wallet ends in ${WALLET.slice(-6)}.`));
    o.id = office.at(o.redirect).order;
    office.pay(o.id);
    assert.equal((await tell(o)).result, 'applied');
    assert.equal((await read(o)).status, 'processing');
  });
  await check('pressing the button again, and twice at once, stays one payment', async () => {
    const o = await buy();
    const count = office.orders.size;
    const again = await s.payAgain(shop, o.orderId, o.orderKey);
    const both = await Promise.all([s.payAgain(shop, o.orderId, o.orderKey), s.payAgain(shop, o.orderId, o.orderKey)]);
    assert.deepEqual(
      [again, ...both].map((a) => a.redirect),
      [o.redirect, o.redirect, o.redirect],
    );
    assert.equal(office.orders.size, count);
  });
  await check('pressed again after it was paid, before the shop heard of it: back to the shop, never to pay twice', async () => {
    const o = await buy();
    office.pay(o.id);
    const count = office.orders.size;
    const again = await s.payAgain(shop, o.orderId, o.orderKey);
    assert.match(again.redirect, /order-received/);
    assert.equal(office.orders.size, count);
    assert.deepEqual([(await read(o)).status, (await read(o)).paymentComplete], ['processing', 1]);
  });
  await check('a changed total gets a new payment, and the earlier one is ended', async () => {
    const o = await buy();
    await shop.inside('add_fee', { id: o.orderId, amount: '5.10' });
    const again = await s.payAgain(shop, o.orderId, o.orderKey);
    const fresh = office.at(again.redirect);
    assert.deepEqual([fresh.amount, fresh.order, office.view(o.id).state], ['25', `${o.id}-2`, 'over']);
    // The message about the earlier one comes now, and must not cancel the order.
    assert.equal((await tell(o)).result, 'applied');
    assert.equal((await read(o)).status, 'pending');
    office.pay(fresh.order);
    await deliver(office.message(fresh.order));
    assert.equal((await read(o)).status, 'processing');
  });
  for (const [when, act] of [
    ['is on its way', (id) => office.busy(id)],
    ['has arrived', (id) => office.pay(id)],
  ])
    await check(`a total changed while the money ${when} starts no second payment, and a person decides`, async () => {
      const o = await buy();
      act(o.id);
      await shop.inside('add_fee', { id: o.orderId, amount: '30' });
      const count = office.orders.size;
      const again = await s.payAgain(shop, o.orderId, o.orderKey);
      assert.match(again.error, /do not pay again/);
      assert.equal(office.orders.size, count);
      office.pay(o.id);
      await tell(o);
      const order = await read(o);
      assert.deepEqual([order.status, order.paid, notes(order, 'this order now costs 49.9 USD')], ['on-hold', false, 1]);
    });
  await check('after its time is over the customer gets a new one; money for the old one waits for a person', async () => {
    const o = await buy();
    office.expire(o.id);
    const again = await s.payAgain(shop, o.orderId, o.orderKey);
    assert.deepEqual([office.at(again.redirect).state, again.redirect === o.redirect], ['open', false]);
    office.pay(o.id);
    await shop.inside('make_due', { ids: [o.orderId] });
    await shop.inside('sweep');
    const order = await read(o);
    assert.deepEqual([order.status, order.paid, notes(order, 'An earlier payment request')], ['on-hold', false, 1]);
  });
  await check('killed before and after asking: the repeat makes no second payment', async () => {
    const o = await buy();
    await shop.inside('add_fee', { id: o.orderId, amount: '1' });
    for (const at of ['before_http', 'after_http']) {
      // The first call ends the earlier one, the second asks for the new one.
      await trap(`/checkout/${o.orderId}`, at, { nth: at === 'before_http' ? 2 : 1 });
      await s.payAgain(shop, o.orderId, o.orderKey).catch(() => {});
      assert.equal(await armed(), false, `not killed ${at}`);
    }
    const again = await s.payAgain(shop, o.orderId, o.orderKey);
    assert.ok(again.redirect, again.error);
    const ours = [...office.orders.keys()].filter((name) => name.startsWith(`${o.orderId}-`));
    assert.deepEqual([ours.length, ours.filter((name) => office.view(name).state === 'open').length], [2, 1]);
  });
  await check('prices in euros are not offered this way', async () => {
    await shop.inside('option', { name: 'woocommerce_currency', value: 'EUR' });
    const euros = await s.placeBlockOrder(shop, mug);
    await shop.inside('option', { name: 'woocommerce_currency', value: 'USD' });
    assert.notEqual(euros.status, 200);
    assert.equal(euros.redirect, undefined);
  });
  await check('while nobody answers, the checkout says so, and the next try works', async () => {
    const cart = await s.fillCart(shop, mug);
    office.down = true;
    const first = await s.placeBlockOrder(shop, mug, { cart });
    office.down = false;
    assert.match(first.error, /This is not your fault, and nothing was charged/);
    const second = await s.placeBlockOrder(shop, mug, { cart });
    if (first.orderId) assert.equal(second.orderId, first.orderId);
    assert.ok(second.redirect, second.error);
  });
});

/** Sends the message of a new order three times at once. The first one is answered only when all three are in the plugin. */
async function threeAtOnce(prepare, verify) {
  const arrived = async () => (await readFile(join(shop.folder, 'arrived.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).length;
  const { o, stock } = await prepare();
  const message = office.message(o.id);
  const before = await arrived();
  let open;
  office.gate = new Promise((done) => (open = done));
  const all = Promise.all([1, 2, 3].map(() => deliver(message)));
  try {
    await shop.sees(async () => (await arrived()) === before + 3);
  } finally {
    office.gate = null;
    open();
  }
  await verify(o, (await all).map((a) => a.result).sort(), stock);
}

group('messages', async () => {
  await check('a made-up "paid" changes nothing: wrong key, no signature, a changed body', async () => {
    const o = await buy();
    const paid = { state: 'paid', received: '19.9', version: 9 };
    const good = office.message(o.id, { changes: paid });
    const calls = office.calls.length;
    const bad = [
      office.message(o.id, { changes: paid, signWith: 'gpk_other' }),
      office.message(o.id, { changes: paid, signWith: '' }),
      { ...good, headers: { 'content-type': 'application/json' } },
      { ...good, body: good.body.replace('"order":', '"order": ') },
    ];
    for (const message of bad) assert.equal((await deliver(message)).status, 401);
    assert.equal(office.calls.length, calls);
    assert.deepEqual([(await read(o)).status, (await read(o)).paid], ['pending', false]);
  });
  await check('even with the right signature it is never taken at its word: the order is read anew', async () => {
    const o = await buy();
    assert.notEqual((await deliver(office.message(o.id, { changes: { state: 'paid', received: '19.9', version: 9 } }))).result, 'applied');
    assert.deepEqual([(await read(o)).status, (await read(o)).paid], ['pending', false]);
  });
  await check('an old one sent again changes nothing: 301 seconds later it is refused, before that it is known', async () => {
    const o = await buyAndPay();
    const before = await effects(o);
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await tell(o)).result, 'known');
    assert.equal((await tell(o, { now: now - 310 })).status, 401);
    assert.equal((await tell(o, { now: now + 400 })).status, 401);
    assert.deepEqual(await effects(o), before);
  });
  await check('one for another order changes nothing here', async () => {
    const o = await buy();
    const other = await buyAndPay();
    const before = await effects(other);
    // The other one's true "paid", under this order's number, and under numbers that are none of ours.
    for (const order of [o.id, '999999-aaaaaaaa', `${o.orderId}-aaaaaaaa`, 'my-own-order'])
      assert.notEqual((await tell(other, { changes: { order } })).result, 'applied');
    assert.deepEqual([(await read(o)).status, (await read(o)).paid], ['pending', false]);
    assert.deepEqual(await effects(other), before);
  });
  await check('a "paid" over another amount than the order is never taken', async () => {
    const o = await buy();
    office.pay(o.id);
    office.orders.get(o.id).units = 100n;
    office.orders.get(o.id).received = 100n;
    assert.equal((await tell(o)).status, 503);
    assert.equal((await read(o)).paid, false);
  });
  await check('the same message three times at once counts once', async () => {
    await threeAtOnce(
      async () => {
        const stock = await s.readStock(shop, mug);
        const o = await buy();
        office.pay(o.id);
        return { o, stock };
      },
      async (o, results, stock) => {
        const e = await effects(o);
        assert.deepEqual([e.status, e.paymentComplete, e.stock], ['processing', 1, stock - 1]);
        assert.deepEqual(results, ['applied', 'known', 'known']);
      },
    );
  });
  await check('a refund message three times at once books one refund', async () => {
    await threeAtOnce(
      async () => {
        const o = await buyAndPay();
        office.giveBack(o.id, '10');
        return { o };
      },
      async (o, results) => {
        assert.deepEqual((await read(o)).refunds, ['10.00']);
        assert.deepEqual(results, ['applied', 'known', 'known']);
      },
    );
  });
  await check('out of order: the older message changes nothing', async () => {
    const o = await buy();
    office.receive(o.id);
    const older = office.message(o.id);
    office.pay(o.id);
    assert.equal((await tell(o)).result, 'applied');
    const before = await effects(o);
    assert.equal((await deliver(older)).result, 'known');
    assert.deepEqual(await effects(o), before);
    assert.equal(before.status, 'processing');
  });
  await check('while nobody answers, the message is not taken, and later it is', async () => {
    const o = await buy();
    office.pay(o.id);
    office.down = true;
    assert.equal((await tell(o)).status, 503);
    office.down = false;
    assert.equal((await tell(o)).result, 'applied');
  });
});

/** All that is in the database. The hook counter lies outside it, and goes up when a request dies after the hook has run. */
const kept = async (o) => ({ ...(await effects(o)), paymentComplete: undefined });

/** Kills the process at the first change, the second, and so on, until the message gets through. */
async function killEverywhere(o, name) {
  const step = has('quick') ? 6 : 1;
  const before = await kept(o);
  for (let nth = 1, kills = 0; ; nth += step) {
    await trap(MESSAGE, 'write', { nth });
    const answer = await tell(o);
    if (await armed()) {
      assert.deepEqual(answer, { status: 200, result: 'applied' });
      await trap('nowhere', 'write');
      say(`      ${name}: killed at ${kills} different changes`);
      assert.ok(kills > 5);
      return;
    }
    kills += 1;
    assert.equal(answer.status, 502);
    assert.deepEqual(await kept(o), before, `something was left after a kill at change ${nth}`);
  }
}

group('killed', async () => {
  await check('killed in the middle of a payment: nothing is left half done, and in the end it counts once', async () => {
    const stock = await s.readStock(shop, mug);
    const o = await buy();
    office.pay(o.id);
    await killEverywhere(o, 'payment');
    const e = await effects(o);
    assert.deepEqual([e.status, e.stock, e.stockReduced], ['processing', stock - 1, true]);
    assert.equal(notes(await read(o), 'Stock levels reduced'), 1);
  });
  await check('killed in the middle of a full refund', async () => {
    const o = await buyAndPay();
    office.giveBack(o.id, '19.90');
    await killEverywhere(o, 'refund');
    const order = await read(o);
    assert.deepEqual([order.status, order.refunds], ['refunded', ['19.90']]);
  });
  await check('killed right after everything was saved: the repeat changes nothing', async () => {
    const o = await buy();
    office.pay(o.id);
    await trap(MESSAGE, 'query', { match: 'RELEASE_LOCK' });
    assert.equal((await tell(o)).status, 502);
    const before = await effects(o);
    assert.deepEqual([before.status, before.paymentComplete], ['processing', 1]);
    assert.equal((await tell(o)).result, 'known');
    assert.deepEqual(await effects(o), before);
  });
  await check('a change the database gave up on, which WooCommerce does not notice, is not kept as done', async () => {
    const o = await buy();
    office.pay(o.id);
    const before = await kept(o);
    const holding = shop.inside('hold_stock', { id: mug });
    await shop.sees(() =>
      access(join(shop.folder, 'holding')).then(
        () => true,
        () => false,
      ),
    );
    assert.equal((await tell(o)).status, 503);
    await writeFile(join(shop.folder, 'let-go'), '');
    await holding;
    assert.deepEqual(await kept(o), before);
    assert.equal((await tell(o)).result, 'applied');
    assert.equal((await effects(o)).stock, before.stock - 1);
  });
});

group('states', async () => {
  await check('arrived but not confirmed is a note and no "paid"; confirmed, it is paid', async () => {
    const o = await buy();
    office.receive(o.id);
    await tell(o);
    let order = await read(o);
    assert.deepEqual([order.status, order.paid, notes(order, 'still has to confirm')], ['pending', false, 1]);
    office.pay(o.id);
    await tell(o);
    order = await read(o);
    assert.deepEqual([order.status, order.paymentComplete], ['processing', 1]);
  });
  await check('its time is over: cancelled. Paid after all: paid, once', async () => {
    const stock = await s.readStock(shop, mug);
    const o = await buy();
    office.expire(o.id);
    await tell(o);
    assert.deepEqual([(await read(o)).status, notes(await read(o), 'time to pay is over')], ['cancelled', 1]);
    office.pay(o.id);
    await tell(o);
    const order = await read(o);
    assert.deepEqual([order.status, order.paymentComplete, await s.readStock(shop, mug)], ['processing', 1, stock - 1]);
  });
  await check('a payment the network reverses holds the goods; there again, the order goes on, still paid once', async () => {
    const stock = await s.readStock(shop, mug);
    const o = await buyAndPay();
    office.undo(o.id);
    await tell(o);
    let order = await read(o);
    assert.deepEqual([order.status, notes(order, 'reversed a payment')], ['on-hold', 1]);
    office.pay(o.id);
    await tell(o);
    order = await read(o);
    assert.deepEqual([order.status, order.paymentComplete, await s.readStock(shop, mug)], ['processing', 1, stock - 1]);
  });
  await check('refunds follow the running total to the cent, and end at exactly the order total', async () => {
    const o = await buyAndPay();
    for (const amount of ['0.01', '7.29', '12.60']) {
      office.giveBack(o.id, amount);
      await tell(o);
    }
    const order = await read(o);
    assert.deepEqual([order.status, order.refunds], ['refunded', ['0.01', '7.29', '12.60']]);
    const page = await (await s.browser(shop)(`/checkout/order-received/${o.orderId}/?key=${o.orderKey}`)).text();
    assert.match(page, /sent your payment back/);
    assert.doesNotMatch(page, /being confirmed/);
  });
  await check('paid twice: paid once here, and only what goes back of the sale itself is a refund', async () => {
    const o = await buyAndPay();
    office.payTwice(o.id);
    await tell(o);
    const seen = [];
    for (const amount of ['19.90', '5']) {
      office.giveBack(o.id, amount);
      await tell(o);
      seen.push((await read(o)).refunds);
    }
    assert.deepEqual(seen, [[], ['5.00']]);
    assert.deepEqual([(await read(o)).status, (await read(o)).paymentComplete], ['processing', 1]);
  });
  await check('messages that got lost: a payment and a refund seen for the first time together', async () => {
    const o = await buy();
    office.pay(o.id);
    office.giveBack(o.id, '9.95');
    await tell(o);
    const order = await read(o);
    assert.deepEqual([order.status, order.paymentComplete, order.refunds], ['processing', 1, ['9.95']]);
  });
  await check('a refund somebody already wrote down in WooCommerce is not written down again', async () => {
    const o = await buyAndPay();
    assert.equal((await shop.inside('manual_refund', { id: o.orderId, amount: '9.95' })).ok, true);
    office.giveBack(o.id, '9.95');
    await tell(o);
    assert.deepEqual((await read(o)).refunds, ['9.95']);
  });
  await check('an order that is paid in another way by now is left alone, with a note', async () => {
    const o = await buy();
    await shop.inside('method', { id: o.orderId, method: 'bacs' });
    await shop.inside('status', { id: o.orderId, status: 'on-hold' });
    office.pay(o.id);
    await tell(o);
    const order = await read(o);
    assert.deepEqual([order.status, order.paid, notes(order, 'changed to another way to pay')], ['on-hold', false, 1]);
  });
});

group('cancelling', async () => {
  const cancel = (o) => shop.inside('status', { id: o.orderId, status: 'cancelled' });
  const sweep = async (o) => {
    await shop.inside('make_due', { ids: [o.orderId] });
    await shop.inside('sweep');
  };
  await check('cancelled in the shop, ended there', async () => {
    const o = await buy();
    await cancel(o);
    assert.equal(office.view(o.id).state, 'over');
  });
  await check('money had arrived: a person is told, and nothing is delivered by itself', async () => {
    const o = await buy();
    office.pay(o.id);
    await cancel(o);
    assert.equal(notes(await read(o), 'money has arrived for it'), 1);
    await tell(o);
    const order = await read(o);
    assert.deepEqual([order.status, order.paid, notes(order, 'Decide: deliver and set')], ['on-hold', false, 1]);
    // The person decides to deliver. A later refund is still booked.
    await shop.inside('status', { id: o.orderId, status: 'processing' });
    office.giveBack(o.id, '19.90');
    await tell(o);
    assert.deepEqual((await read(o)).refunds, ['19.90']);
  });
  await check('nobody answered at that moment, or somebody was just paying: the scheduled check settles it', async () => {
    const [away, paying] = [await buy(), await buy()];
    office.down = true;
    await cancel(away);
    office.down = false;
    office.busy(paying.id);
    await cancel(paying);
    assert.equal(notes(await read(paying), 'money has arrived for it'), 0);
    office.undo(paying.id);
    for (const o of [away, paying]) {
      await sweep(o);
      assert.equal(office.view(o.id).state, 'over');
    }
  });
  await check("WooCommerce's own timer waits while the customer may still pay, and ends it there too afterwards", async () => {
    const o = await buy();
    await shop.inside('time_out', { ids: [o.orderId] });
    assert.equal((await read(o)).status, 'pending');
    await shop.inside('payment_over', { id: o.orderId });
    await shop.inside('time_out', { ids: [o.orderId] });
    assert.deepEqual([(await read(o)).status, office.view(o.id).state], ['cancelled', 'over']);
  });
});

group('healing', async () => {
  await check('the page was closed and the message got lost: the thank-you page finds the payment', async () => {
    const o = await buy();
    const go = s.browser(shop);
    const page = `/checkout/order-received/${o.orderId}/?key=${o.orderKey}`;
    assert.match(await (await go(page)).text(), /waiting for your payment/i);
    const calls = office.calls.length;
    await s.browser(shop)(`/checkout/order-received/${o.orderId}/?key=wrong`);
    assert.equal(office.calls.length, calls);
    office.pay(o.id);
    await shop.inside('ask_again', { id: o.orderId });
    await go(page);
    assert.equal((await read(o)).status, 'processing');
  });
  await check('nobody ever came back: the scheduled check finds the payment, although 25 orders before it fail or are gone', async () => {
    const o = await buy();
    office.pay(o.id);
    const bad = [];
    for (let i = 0; i < 3; i++) bad.push(await buy());
    office.down = (call) => bad.some((b) => call.includes(b.id));
    const gone = Array.from({ length: 22 }, (_, i) => 900_000 + i);
    await shop.inside('make_due', { ids: [...bad.map((b) => b.orderId), ...gone, o.orderId] });
    const runs = [await shop.inside('sweep'), await shop.inside('sweep')];
    office.down = false;
    assert.deepEqual(
      runs.map((r) => r.status),
      ['complete', 'complete'],
    );
    assert.equal((await read(o)).status, 'processing');
  });
});

group('removing', async () => {
  await check('switched off and deleted: no scheduled check, no settings and no key are left', async () => {
    assert.deepEqual(await shop.inside('uninstall'), { scheduled: false, left: [] });
  });
});

try {
  say(`shop ${shop.url}${broken ? `, WITHOUT its ${broken}` : ''}`);
  office = await startOffice();
  office.hook = `${shop.url}/wp-json/${MESSAGE}`;
  mug = await s.addProduct(shop, { stock: 1_000 });
  const only = value('only')?.split(',');
  if (only) await connect();
  for (const { name, work } of groups) if (!only || only.includes(name)) await work();
  const log = (await shop.log())
    .split('\n')
    .filter((line) => /intafaced-for-woocommerce|Intafaced\\/.test(line) && !/broken by the test|try restarting transaction/.test(line));
  await check('PHP had nothing to complain about in the plugin', async () => assert.deepEqual(log, []));
} catch (err) {
  failed.push('the run itself');
  console.error(err);
  console.error((await shop.log()).slice(-3_000));
} finally {
  await office?.stop();
  await shop.stop();
}
say(`${passed} checks passed, ${failed.length} failed${failed.length ? `: ${failed.join('; ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
