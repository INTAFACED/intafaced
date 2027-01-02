// Get paid by it, Live on it, Learn and Tomorrow, elsewhere: one account from a win to a computer they never used.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as kit from '../kit.mjs';
import { dollars, drawsLevel, holds, levels, signed, STOP, until, visit } from '../day.mjs';
import { centsDown, exact, holdsBelong, judge, movement, once, stands, tellsStop } from '../reckon.mjs';

const { fail, units, wait } = kit;
// A walk by hand brings only tooling/walk beside the app, so this comes from the app that is walked.
const app = (file) => import(pathToFileURL(path.resolve(file)).href);
const { ROOMS } = await app('tooling/beta/beta-rooms-list.mjs');
const { GATE_URL } = await app('tooling/scripts/local-test-facts.mjs');
const plus = (n) => (n > 0n ? '+' : '') + dollars(n);
const sheet = (t) => t.page.getByRole('dialog').last();

/** The most that may leave one person in 24 hours (`MONEY_DAY_MOST` in tooling/beta/beta-rooms-list.mjs). */
const DAY_MOST = units(ROOMS.find((room) => room.name === 'money').settings.MONEY_DAY_MOST);
/** What of it Money says can go now: all of it, or what the limit for 24 hours leaves after what they paid others today. */
const goes = (amount, paid) => (amount < DAY_MOST - paid ? amount : DAY_MOST - paid);
/**
 * What "You can spend" says in Money, on each of them, until it is this. Where the limit for 24 hours holds some of it back, both figures have to be
 * right: what can go now, and what is there in all.
 */
export async function canSpend(amount, ...all) {
  for (const t of all) {
    const paid = t === friend ? friendPaid : paidToday;
    await visit(t, '/money');
    await until(
      `${t.size}: they have ${dollars(amount)} to spend, and ${dollars(goes(amount, paid))} of it can go now`,
      () => says(t, amount),
      150_000,
    );
  }
}
/** Whether Money says right now that they have this, or what it says instead. */
async function says(t, amount) {
  const paid = t === friend ? friendPaid : paidToday;
  const text = await t.page.evaluate(() => document.body.innerText);
  const now = /You can spend(?: now)?\s+(\$[\d,.]+\d)/.exec(text)?.[1];
  const there = /(\$[\d,.]+\d) is there in all/.exec(text)?.[1] ?? now;
  return (
    (there === dollars(amount) && now === dollars(goes(amount, paid))) ||
    `it says ${now} now, of ${there}, and it should be ${dollars(amount)}`
  );
}
/**
 * The same with savings in it. Their interest can pass a whole cent between the service's answer and the page, so where the two differ both are read
 * again. Every time it has to be the exact cent.
 */
async function canSpendWithSavings(...all) {
  for (const t of all)
    await until(
      `${t.size}: they can spend what is in the wallet and in savings`,
      async () => {
        const { savings } = await answered(t, '/my/savings', '/savings/v1/overview');
        const amount = units(KEEP) + centsDown(savedNow(savings));
        await visit(t, '/money');
        let said;
        for (let i = 0; i < 20 && (said = await says(t, amount)) !== true; i++) await wait(250);
        return said;
      },
      90_000,
    );
}
/** An amount as a page writes it. */
const read = (text) => units(text.replaceAll(',', ''));
const MONEY = String.raw`\$([\d,]+\.\d\d)`;
/** What the open review says, each of the three from its own place in it. */
export async function reviewOf(t, { pays = false } = {}) {
  let review;
  await until('the review says what leaves, what it costs and what arrives', async () => {
    const text = await sheet(t).innerText();
    const find = (words) => new RegExp(words).exec(text);
    if (pays) {
      const [gets, cost, wallet] = [
        find(`gets\\s+${MONEY}`),
        find(`It costs you\\s+(?:(Nothing extra)|${MONEY})`),
        find(`In your wallet\\s+${MONEY}\\s*→\\s*${MONEY}`),
      ];
      if (!gets || !cost || !wallet) return text;
      review = { out: read(wallet[1]) - read(wallet[2]), fee: cost[1] ? 0n : read(cost[2]), arrives: read(gets[1]) };
    } else {
      const [out, fee, arrives] = [find(`Leaves\\s+${MONEY}`), find(`Fee\\s+${MONEY}`), find(`Arrives\\s+${MONEY}`)];
      if (!out || !fee || !arrives) return text;
      review = { out: read(out[1]), fee: read(fee[1]), arrives: read(arrives[1]) };
    }
    return true;
  });
  return review;
}

/** The dollars of everybody's own wallet, on the chain of this machine. What lies there and what moved is asked of the chain itself, past the app. */
const TOKEN = ROOMS.find((room) => room.name === 'money').settings.MONEY_TOKEN;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const TO_18 = 10n ** 12n;
const word = (address) => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;
async function chain(method, params) {
  const r = await fetch(GATE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const { result, error } = await r.json();
  return result ?? fail(`the chain answered ${r.status} to ${method}: ${error?.message}`);
}
export const inWallet = async (address) =>
  BigInt(await chain('eth_call', [{ to: TOKEN, data: `0x70a08231${word(address).slice(2)}` }, 'latest'])) * TO_18;
/** Every transfer of dollars that ever touched this wallet. */
export async function transfers(address) {
  const of = (...topics) => chain('eth_getLogs', [{ address: TOKEN, fromBlock: '0x0', toBlock: 'latest', topics: [TRANSFER, ...topics] }]);
  return [...(await of(word(address))), ...(await of(null, word(address)))].map(({ topics, data, transactionHash }) => ({
    from: `0x${topics[1].slice(-40)}`,
    to: `0x${topics[2].slice(-40)}`,
    amount: BigInt(data) * TO_18,
    tx: transactionHash.toLowerCase(),
  }));
}
/** Waits until a wallet has changed by something, and says by how much, below zero where it lost some. Whether that is right is for `judge`. */
export async function changed(address, before) {
  let by;
  await until('the wallet’s balance changes', async () => (by = (await inWallet(address)) - before) !== 0n || 'it is as before', 60_000);
  return by;
}
/** What the app's own service answers this device while it opens a room. */
export async function answered(t, room, end) {
  let said = null;
  const hears = async (r) => {
    const u = new URL(r.url());
    const together = u.pathname.endsWith('/together');
    const at = (together ? u.searchParams.getAll('ask') : [u.pathname]).findIndex((one) => one.split('?')[0].endsWith(end));
    if (at < 0 || !r.ok()) return;
    const body = await r.json().catch(() => null);
    said = (together ? body?.answers?.[at]?.body : body) ?? said;
  };
  t.page.on('response', hears);
  try {
    await visit(t, room);
    await until(`${room} asks for ${end}`, async () => said !== null || 'no answer yet');
  } finally {
    t.page.off('response', hears);
  }
  return said;
}
/** Opens the form to pay somebody or to ask them, with the amount in it and the person chosen. */
export async function between(t, way, amount, name) {
  await visit(t, '/money');
  await t.page.getByRole('button', { name: way, exact: true }).first().tap();
  // Paying begins in the room that also scans. A name typed there opens the same form with the person in it.
  if (way === 'Pay') {
    await t.page.getByRole('textbox', { name: 'Pay to' }).fill(name);
    await t.page
      .getByRole('status')
      .getByRole('button', { name: new RegExp(name) })
      .first()
      .tap();
  }
  const inputs = sheet(t).locator('input');
  await inputs.first().waitFor();
  await inputs.first().fill(amount);
  if (way !== 'Pay') {
    const known = sheet(t).getByRole('button', { name }).first();
    // Somebody they paid before stands there already. Anybody else is found by the name.
    if (!(await kit.vis(known))) await inputs.nth(1).fill(name);
    await known.tap();
  }
  await sheet(t)
    .getByRole('button', { name: new RegExp(`^(Review|${way} )`) })
    .last()
    .tap();
}

// What the rows hand on to each other.
let friend;
/** Dollars in their own wallet and in Spending: both can be spent. */
let spendable = 0n;
/** Every movement of the day, as the terms have it. */
const agreed = [];
/** What lay in each place before the first of them. */
let before;
/** The stop of the trade that stays open all day. */
let outstanding;
/** What savings may keep of a deposit: the pool rounds down by a millionth of a dollar. */
const ROUNDING = units('0.000001');
const KEEP = '900';
/** What left for somebody else today, the payer's and the friend's. */
let paidToday = 0n;
let friendPaid = 0n;
let costs = 0n;
let moved = 0n;
export const stopOf = async (at) =>
  JSON.stringify(
    (await at.exits('BTC', STOP)).map((o) => [o.venueOrderId, o.side, o.amount, o.remaining, o.trigger.price, o.trigger.state]),
  );
/** What the rows handed on, as it stands now, for a walk that goes another way from there (interrupted.mjs). */
export const sofar = () => ({ friend, spendable, before, outstanding, agreed: [...agreed] });
/** One more payment to the friend: what the review, both wallets and the limit for the day have to come to after it. */
export async function paidFriend(pay, { review, had }) {
  agreed.push(pay);
  judge(pay, { review, left: -(await changed(had.user, had.payer)), came: await changed(friend.user, had.friend) });
  spendable -= pay.out;
  paidToday += pay.out;
}
const closed = async (at, coin) =>
  (await at.fills())
    .filter((f) => f.symbol === `${coin}-PERP`)
    .reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n) +
  (await at.funding()).filter((f) => f.symbol === `${coin}-PERP`).reduce((n, f) => n + signed(f.amount), 0n);

/** What savings are worth, once that is what went in, less the pool's rounding and with less than a cent of interest in the minutes of a walk. */
function savedNow({ worth, putIn, takenOut }) {
  const [is, went] = [units(worth), stands(before, agreed).savings];
  if (units(putIn) !== went || units(takenOut) !== 0n)
    fail(`${putIn} went into savings and ${takenOut} came out, and it should be ${exact(went)}`);
  if (is < went - ROUNDING || is >= went + units('0.01')) fail(`savings are worth ${exact(is)}, and ${exact(went)} went in`);
  return is;
}

/** Whose an address is: their own wallet, the friend's, savings, or somebody else's. */
export function whose(me, overview) {
  const places = new Map([[me, 'wallet'], [friend.user, 'friend'], ...overview.at.map((one) => [one.toLowerCase(), 'savings'])]);
  return (address) => places.get(address?.toLowerCase()) ?? 'somebody else';
}
/** What is promised and may still leave is a movement of the day each, and nothing waits beside them. Says how many there are. */
export async function nothingElseHeld(t, named, overview) {
  const { open, signed: alone, sending } = await answered(t, '/my/limits', '/money/v1/open');
  const held = [...open, ...alone, ...sending].map((one) => ({ from: 'wallet', to: named(one.to), amount: units(one.amount) }));
  holdsBelong(agreed, held);
  for (const [what, sum] of [
    ['savings speak for', overview.spokenFor],
    ['on its way out of savings is', overview.coming],
  ])
    if (units(sum ?? fail(`nobody can say what ${what}`)) !== 0n) fail(`${what} ${sum}, and nothing of the day accounts for it`);
  return held.map((one) => `${exact(one.amount)} to ${one.to}`).join(', ') || 'nothing';
}

export async function amongFriends({ lt, ph, part, proof, user }) {
  await part('A friend is paid by name, and has it to the cent', async () => {
    if (!moved) fail('the win wasn’t paid out, so there is nothing to live on');
    friend = await kit.another('phone', 'friend');
    friend.page.setDefaultTimeout(8_000);
    await visit(friend, '/money');
    // Nobody is found by their name before they say so (#22103).
    await friend.page.getByRole('button', { name: 'Let others find me', exact: true }).tap();
    let name;
    await until('the friend can be found by their name', async () => {
      const text = await friend.page.evaluate(() => document.body.innerText);
      name = /You are @(\w+)/.exec(text)?.[1];
      return Boolean(name) || (/Others can’t find @\w+ yet/.exec(text)?.[0] ?? 'their name isn’t shown');
    });
    const had = { payer: await inWallet(user()), friend: await inWallet(friend.user) };
    const pay = movement('A friend is paid', { way: 'to a person', from: 'wallet', to: 'friend', out: units('10.25') });
    await between(ph, 'Pay', '10.25', name);
    const review = await reviewOf(ph, { pays: true });
    await holds(ph);
    agreed.push(pay);
    judge(pay, { review, left: -(await changed(user(), had.payer)), came: await changed(friend.user, had.friend) });
    spendable -= units('10.25');
    paidToday += units('10.25');
    await canSpend(kit.here.people.first + units('10.25'), friend);
    await canSpend(spendable, ph, lt);
    await proof(ph);
  });
  await part('The friend is asked for money, and pays', async () => {
    await visit(ph, '/money');
    const name = /To @(\w+)/.exec(await ph.page.evaluate(() => document.body.innerText))?.[1] ?? fail('the payment is not listed');
    await between(ph, 'Ask', '4.15', name);
    await visit(friend, '/money');
    await friend.page.getByText('asks you').first().tap();
    await sheet(friend)
      .getByRole('button', { name: /^(Pay|Review)/ })
      .last()
      .tap();
    const had = { payer: await inWallet(friend.user), me: await inWallet(user()) };
    const back = movement('The friend pays', { way: 'to a person', from: 'friend', to: 'wallet', out: units('4.15') });
    const review = await reviewOf(friend, { pays: true });
    await holds(friend);
    agreed.push(back);
    judge(back, { review, left: -(await changed(friend.user, had.payer)), came: await changed(user(), had.me) });
    spendable += units('4.15');
    friendPaid += units('4.15');
    await canSpend(spendable, ph, lt);
    await canSpend(kit.here.people.first + units('6.10'), friend);
    await proof(lt);
  });
  await part('What they paid themselves is there to spend, to the cent', async () => {
    if (!agreed.some((one) => one.what === 'Pay myself')) fail('they didn’t pay themselves');
    await canSpend(spendable, ph, lt);
  });
  await part('A card for shops', async () => {
    await visit(ph, '/my/card');
    await until('the card’s page is read', async () => /Card/.test(await ph.page.evaluate(() => document.body.innerText)) || 'not yet');
    const makes = ph.page.getByRole('button', { name: /^Create card/ });
    if (!(await kit.vis(makes))) return 'no new card can be made here yet';
    await makes.tap();
    await until('the card is theirs', async () => !(await kit.vis(makes)) || 'not yet');
    return null;
  });
}
export async function saves({ lt, ph, part, user, print }) {
  await part('What they don’t need now goes into savings, to the cent', async () => {
    const had = await inWallet(user());
    const save = movement('Saving', {
      way: 'into savings',
      from: 'wallet',
      to: 'savings',
      out: stands(before, agreed).wallet - units(KEEP),
    });
    await visit(ph, '/my/savings');
    await ph.page.getByRole('textbox', { name: /Keep in wallet/ }).fill(KEEP);
    let review;
    await until('the page says what goes in', async () => {
      const text = await ph.page.evaluate(() => document.body.innerText);
      const goes = new RegExp(`${MONEY} goes into savings`).exec(text);
      if (!goes || !text.includes(`$${KEEP} stays in your wallet`) || !text.includes('We pay the network fees')) return text;
      review = { out: read(goes[1]), fee: 0n, arrives: read(goes[1]) };
      return true;
    });
    await ph.page.getByRole('button', { name: 'Turn on savings', exact: true }).tap();
    agreed.push(save);
    const left = -(await changed(user(), had));
    let overview;
    await until('the deposit is in savings', async () => {
      overview = await answered(ph, '/my/savings', '/savings/v1/overview');
      return units(overview.savings.putIn) > 0n || 'nothing is in it';
    });
    judge(save, { review, left, came: units(overview.savings.putIn) });
    // The network can still take the last payments back, so they are held now and not at the end of the day.
    print(`held then: ${await nothingElseHeld(ph, whose(user(), overview), overview)}`);
    spendable = units(KEEP) + centsDown(savedNow(overview.savings));
    await canSpendWithSavings(ph, lt);
  });
}
/**
 * What the trade itself says of its stop: its row on the desk, or its own page on the phone, where a person goes from the coin. Never the chart, the
 * order it began with, or another market. A stop the page calls old, late, uncertain or for a part reads as other words.
 */
export async function stopSaid(t, coin) {
  if (t.size !== 'phone') {
    const row = t.page.locator(`table.openPositions:not([data-last]) tr[data-market="${coin}-PERP"]:visible`);
    return row.evaluate(
      (tr, of) => {
        const exits = tr.querySelector(`[aria-label="Edit ${of} exits"]`);
        const [name, side] = [...tr.querySelectorAll('.marketLink > *')].map((one) => one.innerText);
        const sure = exits.className === '' ? '' : 'not certain, ';
        const way = /Long|Short/.exec(side)?.[0].toLowerCase();
        return `${name} ${way}: ${sure}all ${tr.querySelector('.keepSize').innerText.trim()}, at ${exits.innerText.split('/')[0].trim()}`;
      },
      coin,
      { timeout: 3_000 },
    );
  }
  const page = sheet(t);
  const covers = page.getByText('Stop loss covers', { exact: true }).locator('..');
  return `${await page.locator('h2').first().innerText({ timeout: 3_000 })}: ${(await covers.innerText({ timeout: 3_000 })).replace(/^Stop loss covers\s*/, '')}`;
}
/** Opens the trade where its stop is told, and waits until that is the one the exchange has on its first record. */
export async function showsStop(t, coin, stop) {
  await visit(t, t.size === 'phone' ? `/coin/${coin}` : `/trade/futures?symbol=${coin}-PERP`);
  if (t.size === 'phone')
    await t.page
      .getByRole('button', { name: /^Trade history/ })
      .first()
      .tap();
  else {
    // Another list may stand in front of the positions, where an order waits.
    const tab = t.page.getByRole('tab', { name: /^Positions/ }).first();
    if (await kit.vis(tab)) await tab.click();
  }
  let said;
  await until(`the ${t.size} shows the stop of the ${coin} trade`, async () => tellsStop(coin, stop, (said = await stopSaid(t, coin))));
  return said;
}
/** Every place by itself on devices they never used, `on(size)`: what lies there, what moved, what is held and the stop. */
export async function accounted({ at, part, user, print, on }) {
  await part('Every dollar and every open commitment is accounted for there', async () => {
    const devices = [await on('laptop'), await on('phone')];
    const should = stands(before, agreed);
    // Each place by itself, so that no two mistakes make up for each other.
    for (const [place, is] of [
      ['wallet', await inWallet(user())],
      ['friend', (await inWallet(friend.user)) - kit.here.people.first],
    ])
      if (is !== should[place]) fail(`the ${place} has ${exact(is)}, and it should be ${exact(should[place])}`);
    await until('trading has what was there, what the trades made and what left', async () => {
      const fills = (await at.fills()).reduce((n, f) => n + signed(f.realisedPnl ?? '0') - signed(f.venueFee) - signed(f.builderFee), 0n);
      const funding = (await at.funding()).reduce((n, f) => n + signed(f.amount), 0n);
      const [is, open] = [await at.equity(), signed((await at.position('BTC')).unrealisedPnl)];
      const sum = should.trading + fills + funding + open;
      return is === sum || `${exact(is)}, and it should be ${exact(sum)}`;
    });
    // The exchange's own list, and the chain's: the same movements, each once, and nothing else.
    const left = await at.departures();
    once(
      agreed.filter((one) => one.from === 'trading'),
      left.map((one) => ({
        from: 'trading',
        to: one.destination.toLowerCase() === user() ? 'wallet' : 'somebody else',
        amount: units(one.amount),
      })),
    );
    for (const one of left)
      if (units(one.accountFee) !== agreed.find((each) => each.from === 'trading').fee) fail(`the exchange kept ${one.accountFee}`);
    const overview = await answered(devices[0], '/my/savings', '/savings/v1/overview');
    const named = whose(user(), overview);
    const paidOut = new Set(left.map((one) => one.txHash?.toLowerCase()));
    const all = (await transfers(user())).map((one) => ({
      from: paidOut.has(one.tx) ? 'trading' : named(one.from),
      to: named(one.to),
      amount: one.amount,
    }));
    const first = { what: 'The first dollars', from: 'somebody else', to: 'wallet', arrives: before.wallet };
    once([first, ...agreed], all);
    print(`held then: ${await nothingElseHeld(devices[0], named, overview)}`);
    if (overview.plan?.keep !== KEEP) fail(`savings keep ${overview.plan?.keep} in the wallet, and they said ${KEEP}`);
    if ((await stopOf(at)) !== outstanding) fail(`the stop is ${await stopOf(at)}, and it was ${outstanding}`);
    if ((await at.waiting('BTC')).length) fail('an order waits that nobody placed');
    await canSpendWithSavings(...devices);
    for (const t of devices) {
      await visit(t, t.size === 'phone' ? '/home' : '/trade/futures?symbol=BTC-PERP');
      await until(
        `the ${t.size} there shows the stop`,
        async () => (await t.page.evaluate(() => document.body.innerText)).includes('58,000') || 'not there',
      );
      print(`the ${t.size} there: ${await showsStop(t, 'BTC', JSON.parse(outstanding)[0])}`);
    }
  });
}

export default {
  /** The win becomes money to live on, and the trade that is still open keeps all it needs. */
  async 'Get paid by it'({ lt, ph, at, part, proof, user }) {
    await part('Before the first win they can spend the first dollars in their own wallet', async () => {
      spendable = kit.here.people.first;
      before = { trading: await at.equity(), wallet: await inWallet(user()) };
      if (before.wallet !== spendable) fail(`${exact(before.wallet)} lies in the wallet, and they were given ${exact(spendable)}`);
      await canSpend(spendable, ph, lt);
    });
    await part('The win leaves trading for what they can spend, to the cent', async () => {
      await lt.long('BTC', 500, { stop: 58000 });
      await lt.long('SOL', 1000, { stop: 140 });
      await kit.price('SOL', 165);
      await lt.close('SOL');
      const open = await at.position('BTC');
      outstanding = await stopOf(at);
      const had = { trading: await at.settled(), wallet: await inWallet(user()) };
      // A third of what was won is offered, down to the cent.
      const win = movement('The win', {
        way: 'out of trading',
        from: 'trading',
        to: 'wallet',
        out: centsDown((await closed(at, 'SOL')) / 3n),
      });
      await visit(ph, '/money');
      const move = ph.page.getByRole('button', { name: /^Move \$/ }).first();
      await move.waitFor({ timeout: 20_000 });
      const offered = read((await move.innerText()).replace(/[^\d.,]/g, ''));
      if (offered !== win.out) fail(`it offers ${exact(offered)}, and a third of the win is ${exact(win.out)}`);
      await move.tap();
      const review = await reviewOf(ph);
      await holds(ph);
      agreed.push(win);
      await until(`${dollars(win.out)} left trading`, async () => {
        const gone = had.trading - (await at.settled());
        return gone === win.out || `${dollars(gone)} left`;
      });
      judge(win, { review, left: had.trading - (await at.settled()), came: await changed(user(), had.wallet) });
      costs = win.fee;
      spendable += win.arrives;
      moved = win.out;
      await canSpend(spendable, ph, lt);
      const now = await at.position('BTC');
      if (now?.size !== open.size || (await at.exits('BTC', STOP)).length !== 1) fail('the open trade is not as it was');
      await proof(ph);
      await proof(lt);
    });
    await part('“Pay myself” on the trade that won', async () => {
      await visit(ph, '/money/activity');
      await ph.page.getByText('SOL sold').last().tap();
      await ph.page.getByText('View trade history').last().tap();
      // Whoever is paid into Spending reads "Pay myself" there, and whoever is paid into their own wallet "Pay with".
      const pays = ph.page.getByRole('button', { name: /^Pay (myself|with) \$/ });
      await pays.waitFor();
      const had = { trading: await at.settled(), wallet: await inWallet(user()) };
      // The win pays once: what "Move" already took of it is not offered again.
      const rest = movement('Pay myself', {
        way: 'out of trading',
        from: 'trading',
        to: 'wallet',
        out: centsDown(await closed(at, 'SOL')) - moved,
      });
      await pays.tap();
      const review = await reviewOf(ph);
      await holds(ph);
      agreed.push(rest);
      await until(`the rest of the win, ${dollars(rest.out)}, left trading`, async () => {
        const gone = had.trading - (await at.settled());
        return gone === rest.out || `${dollars(gone)} left`;
      });
      judge(rest, { review, left: had.trading - (await at.settled()), came: await changed(user(), had.wallet) });
      costs += rest.fee;
      spendable += rest.arrives;
    });
  },
  /** They pay a friend, and the friend pays them. */
  async 'Live on it'(row) {
    await amongFriends(row);
    await saves(row);
  },
  /** Their own numbers. */
  async Learn({ lt, ph, at, part, proof, both }) {
    let results;
    await part('What each trade brought, after its costs, on both', async () => {
      await ph.long('ETH', 500, { stop: 2900 });
      await kit.price('ETH', 2950);
      await ph.close('ETH');
      results = [await closed(at, 'SOL'), await closed(at, 'ETH')];
      if (results[0] <= 0n || results[1] >= 0n) fail(`one should have won and one lost: ${results.map(plus).join(' and ')}`);
      await both('/money/activity', results.map(plus));
      await proof(lt);
      await proof(ph);
    });
    await part('What it costs them, when they ask', async () => {
      const paid = (await at.fills()).reduce((n, f) => n + signed(f.venueFee) + signed(f.builderFee), costs);
      for (const t of [lt, ph]) {
        await visit(t, '/home');
        const said = await t.ask('how much did i pay in fees');
        if (!said.includes(dollars(paid))) fail(`the ${t.size} says “${said.slice(0, 200)}”, and it was ${dollars(paid)}`);
      }
    });
    await part('Which trade was best and which was worst, when they ask', async () => {
      for (const t of [lt, ph])
        for (const [which, coin, made] of [
          ['best', 'SOL', results[0]],
          ['worst', 'ETH', results[1]],
        ]) {
          await visit(t, '/home');
          const said = (await t.ask(`${which} trade`)).replaceAll('\u2060', '');
          const first = said.slice(0, said.indexOf(dollars(made).slice(-3)) + 3);
          if (!first.includes(coin) || !first.includes(plus(made))) fail(`the ${t.size} says “${said.slice(0, 200)}”`);
        }
    });
  },
  /** Their desk follows them. What they hadn't sent doesn't. */
  async 'Tomorrow, elsewhere'({ lt, at, part, proof, elsewhere, user, print }) {
    const there = {};
    /** A device they never used, signed in once for the whole row. */
    const on = async (size) => {
      there[size] ??= await elsewhere(size);
      there[size].page.setDefaultTimeout(8_000);
      return there[size];
    };
    const LIST = '[data-box^="watchlist"]';
    await part('Their list and their own line on the chart are there', async () => {
      await visit(lt, '/trade/futures');
      await lt.ask('star AVAX');
      await lt.page.keyboard.press('Enter');
      await visit(lt, '/trade/futures?symbol=BTC-PERP');
      const drawn = await drawsLevel(lt, 'BTC');
      const fresh = await on('laptop');
      await until(
        'the line is there',
        async () => {
          await visit(fresh, '/trade/futures?symbol=BTC-PERP');
          const now = await levels(fresh, 'BTC');
          return (now.length === 1 && now[0] === drawn) || `drawn at ${drawn}, and there ${JSON.stringify(now)}`;
        },
        30_000,
      );
      const list = (await fresh.page.locator(LIST).first().innerText()).split('Most traded')[0];
      if (!/\bAVAX\b/.test(list)) fail(`AVAX is not on the list there: ${list.slice(0, 200)}`);
      await proof(fresh);
    });
    await part('A word of their own is the same trade there, at the new price, and on a new phone', async () => {
      await visit(lt, '/trade/futures');
      await lt.ask('long sol risk $100 stop 132');
      await lt.page.keyboard.press('Control+s');
      await lt.page.getByRole('dialog').last().locator('input').first().waitFor();
      await lt.page.keyboard.type('mornin');
      await lt.page.keyboard.press('Enter');
      await wait(2500);
      // The stop was a fifth below the price, so it is a fifth below the new one.
      await kit.price('SOL', 170);
      for (const t of [await on('laptop'), await on('phone')])
        await until(
          `the ${t.size} there knows the word`,
          async () => {
            await visit(t, t.size === 'phone' ? '/home' : '/trade/futures');
            const said = await t.ask('mornin sol 100');
            return ['Long SOL', '$100', '136.00'].every((one) => said.includes(one)) || said;
          },
          30_000,
        );
      await proof(await on('phone'));
    });
    await part('An order they hadn’t sent is not there, and none was sent', async () => {
      const [laptop, phone] = [await on('laptop'), await on('phone')];
      const sent = await at.entries('LINK');
      await visit(lt, '/trade/futures?symbol=LINK-PERP');
      const size = (t) =>
        t.page
          .getByRole('form', { name: /^Order for / })
          .first()
          .locator('input');
      await size(lt).first().waitFor();
      await lt.page
        .getByRole('textbox', { name: /^(Size|Risk)$/ })
        .first()
        .fill('777');
      await wait(2500);
      await visit(laptop, '/trade/futures?symbol=LINK-PERP');
      await size(laptop).first().waitFor();
      await visit(phone, '/coin/LINK');
      await phone.page.getByRole('button', { name: 'Long', exact: true }).last().tap();
      await sheet(phone).locator('input').first().waitFor();
      await wait(1500);
      for (const t of [laptop, phone]) {
        const typed = await t.page.locator('input').evaluateAll((all) => all.map((one) => one.value));
        if (typed.includes('777')) fail(`the ${t.size} there has the order they hadn’t sent`);
      }
      if ((await at.entries('LINK')) !== sent) fail('an order went out');
    });
    await accounted({ at, part, user, print, on });
    for (const t of Object.values(there)) await t.ctx.close().catch(() => {});
  },
};
