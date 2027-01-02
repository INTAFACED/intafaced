// The whole launch day on one machine: a hundred people come through a leader's link and trade, the market crashes as it did on 10 October 2025, in
// the middle of it svc-trade dies and then the whole machine, which comes back from the copy outside; somebody presses the off switch, and the day
// closes: every person's stop, screen and money against the exchange, our fee and the leader's share against the ledger, nothing sent twice, nobody's
// data with somebody else, and no alarm that stayed silent. Everything random follows from one number, the seed.
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { sayYes, watchOutside } from './alarms.mjs';
import { kill, sql, takeAway } from './bad-day.mjs';
import { dollars, exchangeId, record, sum, there, units } from './day-there.mjs';
import { phones } from './phone.mjs';
import { OUTSIDE as KEPT } from './settings.mjs';
import { ROOT, compose, healthy, onHost, pause, run, services, weight } from './stack.mjs';

const OUTSIDE = ['outside', 'mail', 'chain'];
const { generatePrivateKey, privateKeyToAccount } = createRequire(new URL('../../apps/customer/package.json', import.meta.url))(
  'viem/accounts',
);
/** On the clock of the real day. */
const WORST_BEGINS = '21:12:00';
const TRADE_DIES = '21:18:30';
const MACHINE_DIES = '21:20:05';
/** An order whose sender died is free again within seconds of trading coming back. */
const HELD_AT_MOST = 6_000;
const START = units('10000');
const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
const middle = (all) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];

/** What the day needs besides what every rehearsal has: leaders' desks that read the same exchange. */
export function daySettings({ env, own }) {
  env.ROOMS = 'partner-desk';
  Object.assign((own['svc-partner-desk'] ??= {}), {
    HL_API_URL: 'http://127.0.0.1:7560',
    PARTNER_DESK_PRACTICE: 'on',
    PARTNER_DESK_BUILDER_ADDRESS: '0x116d8f7751e72306d499dd61ae826e46a726c632',
    PARTNER_DESK_APP_FEE_TENTHS_BP: '25',
    PARTNER_DESK_LEADER_SHARE_MAX: '25000',
    PARTNER_DESK_EARLY_SHARE: '70000',
    PARTNER_DESK_EARLY_DAYS: '365',
    PARTNER_DESK_EARLY_MOST: '8',
    // As on the beta, whose exchange is one program too: no answer there is older than its moment, and nobody counts requests.
    VENUE_LAG_MS: '5000',
    DEEP_READ_MS: '15000',
    VENUE_WEIGHT_PER_MINUTE: '100000',
  });
  // The day's hours are minutes here, so our fee is read at a faster pace than the real exchange lets one address ask: three accounts a minute.
  Object.assign((own['svc-trade'] ??= {}), {
    TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: '60',
    TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: '60',
    TRADE_BUILDER_FEE_RECON_INTERVAL_MS: '30000',
  });
}

/** A leader on the desks' own page: signs in with a wallet, makes a group and gets its link. */
async function leader() {
  const wallet = privateKeyToAccount(generatePrivateKey());
  const owner = wallet.address.toLowerCase();
  await record(owner, '/account-summary');
  const { nonce, message } = await there('/desk/v1/session/challenge', { address: owner });
  const { token: key } = await there('/desk/v1/session', { nonce, signature: await wallet.signMessage({ message }) });
  const made = { name: 'Launch day group', ledBy: '@launchday', recipients: [{ address: owner, share: 20_000 }] };
  const desk = await there('/desk/v1/desks', made, { key });
  return { owner, wallet, key, id: desk.id, code: desk.inviteCode };
}

/** As onHost, without holding up the phones and the clock of this day. */
const later = (...words) =>
  new Promise((done) => {
    spawn('node', ['tooling/host/host.mjs', ...words], { cwd: ROOT, stdio: 'inherit' }).on('exit', (code) => done(code === 0));
  });

export async function day({ note, fail, founders, ca, seed, people: many, minutes, report }) {
  const now = async () => (await there('/market/now')).clock;
  const until = async (clock) => {
    while ((await now()) < clock) await pause(200);
  };
  const tell = async (line) => note(`[${await now()}] ${line}`);

  const head = await leader();
  note(`a leader signed in with their wallet, made a group and has its link; a fifth of our fee on their people's trades is theirs`);
  const { phone, heard, close } = await phones();
  for (const [i, { userId }] of founders.entries()) sayYes(phone, `founder ${i + 1}`, userId);
  watchOutside()();

  const begins = clockBefore(WORST_BEGINS, minutes + 1);
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) await there('/exchange/test/set-depth', { symbol, dollars: 100_000 });
  if (!(await there('/market/play', { from: begins })).ok) throw new Error(`the market does not begin at ${begins}`);
  const opened = Date.now();
  const got = { came: [], trades: [], asked: [], outs: [], spreads: [], trouble: [], again: [] };
  const answers = new Map();
  const work = new Worker(new URL('./day-people.mjs', import.meta.url), {
    workerData: { ca, people: many, seed, minutes, invite: head.code },
  });
  let broken = null;
  work.on('error', (err) => fail(`the people broke off: ${(broken = err).message}`));
  work.on('message', (one) => {
    if (one.came) got.came.push(one.came);
    else if (one.trade) got.trades.push(one);
    else if (one.asked) got.asked.push(one);
    else if (one.out) got.outs.push({ ...one.out, ms: one.ms });
    else if (one.spread) got.spreads.push(one.spread);
    else if (one.again) got.again.push(one.again);
    else if (one.trouble) {
      got.trouble.push({ ...one, at: Date.now() });
      console.log(`  somebody can't get on (${one.kind ?? one.owner}): ${one.trouble.slice(0, 400)}`);
    } else if (one.answer) answers.get(one.answer)?.(one.said);
  });
  const ask = (what) =>
    new Promise((yes, no) => {
      if (broken) return no(broken);
      answers.set(what, (answer) => (answer?.failed ? no(new Error(`${what}: ${answer.failed}`)) : yes(answer)));
      work.postMessage(what);
    });

  await until(WORST_BEGINS);
  const early = got.trouble.splice(0);
  for (const words of new Set(early.map((one) => one.trouble.replace(/0x[0-9a-f]+/g, '…').slice(0, 300))))
    fail(`before the crash somebody could not get on: ${words}`);
  const refused = got.trades.filter((one) => !one.accepted);
  for (const one of refused.slice(0, 5)) fail(`before the crash an entry was not taken: ${JSON.stringify(one.why).slice(0, 300)}`);
  const kinds = Object.entries(Object.groupBy(got.came, (one) => one.kind)).map(([kind, all]) => `${kind} ${all.length}`);
  await tell(
    `${got.came.length} of ${many} people came through the link in ${minutes} minutes (${kinds.join(', ')}); ${got.trades.length} entries, ${got.spreads.length} orders over time, ${got.outs.length} withdrawals; half of the people were in within ${s(middle(got.came.map((one) => one.ms)))}; the machine holds ${weight()}`,
  );
  if (heard.length) fail(`phones rang although nothing was wrong: ${heard.map((one) => one.title).join(', ')}`);

  await tell(
    'the crash begins: bitcoin falls from 113,750 to 102,000 within nine minutes, every second as it was; the books get four fifths thinner',
  );
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) await there('/exchange/test/set-depth', { symbol, dollars: 20_000 });
  await until(TRADE_DIES);
  const lasting = services().filter((name) => !OUTSIDE.includes(name) && !/migrate|streams/.test(name));
  const pressed = ask('press');
  await pause(2_000);
  const died = Date.now();
  kill(['svc-trade']);
  const dead = Date.now();
  const [[middleOf]] = sql(
    `SELECT count(*) FROM trade.user_venue_actions WHERE sending_until > now() AND (last_outcome->>'definite') IS DISTINCT FROM 'true'`,
  );
  work.postMessage('enough');
  await pause(3_000);
  const down = await healthy(lasting, 80, { patient: true });
  for (const one of down) fail(`${one.name} did not come back after svc-trade died: ${JSON.stringify(one)}`);
  const healed = Date.now();
  await tell(`svc-trade died in the middle of it and was healthy again after ${s(healed - died)}`);
  await pressed;
  await longestWait({ got, dead, inside: Number(middleOf), note: tell, fail });

  await until(MACHINE_DIES);
  const lost = Date.now();
  takeAway(OUTSIDE);
  await there('/market/pays', {});
  await tell('the whole machine is gone: every container, disk, setting and image');
  if (!(await later('back', `${KEPT}/recovery-sheet.txt`, '--store-ca', `${KEPT}/ca.pem`)))
    return fail('the lost machine did not come back');
  if (!(await later('open'))) return fail('the door of the machine that came back does not open');
  const back = Date.now();
  await tell(`a new machine stands, back from the copy outside ${s(back - lost)} after the loss, and its door is open`);
  const rang = heard.find((one) => one.alarm?.id === 'site-gone' && one.at > lost);
  if (rang) note(`a founder's phone rang ${s(rang.at - lost)} after the machine was gone: "${rang.title}"`);
  else fail('the machine was gone and no phone rang');

  await pause(60_000);
  await offSwitch({ note: tell, fail, got });
  work.postMessage('stop');
  while (!(await there('/market/now')).over) await pause(1_000);
  await pause(30_000);
  await ask('home');
  await ask('cash');
  await tell(
    `the market stands still at the end of the crash; whoever wanted their money out has asked for it (${got.outs.length} in all)`,
  );
  // Somebody who asks in the seconds without trading, or while the machine is gone, gets no answer. Anywhere else that is a fault.
  const away = (at) => (at >= died && at < healed + 15_000) || (at >= lost && at < back + 60_000);
  const after = got.trouble.filter((one) => !away(one.at));
  const unheard = got.trouble.length - after.length;
  if (unheard) note(`${unheard} times somebody got no answer while trading or the whole machine was away, and every time it was said`);
  if (got.again.length) note(`${got.again.length} people had to confirm their withdrawal a second time, because their sign-in had changed`);
  for (const words of new Set(after.map((one) => one.trouble.replace(/0x[0-9a-f]+/g, '…').slice(0, 300))))
    fail(`somebody could not get on: ${words}`);

  const moved = await there('/market/moved');
  const stops = await everyStop({ got, moved, note, fail, lost, back });
  await everyScreen({ ask, got, note, fail });
  await everyCent({ got, note, fail });
  await nothingTwice({ got, note, fail });
  await everyPayout({ got, note, fail });
  await told({ stops, note, fail, back });
  const strangers = await ask('strangers');
  if (strangers.got.length)
    fail(
      `somebody read or moved what is another person's, ${strangers.got.length} times: ${JSON.stringify(strangers.got.slice(0, 3)).slice(0, 700)}`,
    );
  else
    note(
      `${strangers.asked} times somebody asked for another person's trades, money or group, or for their money itself: nobody got anything`,
    );
  await ourFee({ got, head, note, fail });
  // The leaders' desks start only when the owner names them, so they are on no fixed list of what has to answer.
  const stopped = Date.now();
  compose(['stop', 'svc-partner-desk'], { quiet: true });
  const rings = () => heard.find((one) => one.alarm?.id === 'app-down' && one.at > stopped);
  while (!rings() && Date.now() - stopped < 120_000) await pause(500);
  if (rings()) note(`the leaders' desks stand still, and a founder's phone rang after ${s(rings().at - stopped)}: "${rings().title}"`);
  else fail("the leaders' desks stood still for two minutes and no phone rang");
  await planted({ got, moved, lost, back, note, fail });
  for (const one of heard.filter((one) => one.broken)) fail(`a push that ${one.phone} could not open: ${one.broken}`);
  if (heard.some((one) => one.phone.endsWith('signed out'))) fail('a phone that was signed out rang');
  note(`what the founders' phones said all day: ${[...new Set(heard.map((one) => `"${one.title}"`))].join(', ') || 'nothing'}`);
  console.log(heard.map((one) => `${new Date(one.at).toISOString()} ${one.phone}: ${one.title} | ${one.body}`).join('\n'));
  report.day = {
    seed,
    minutes,
    people: many,
    opened,
    lost,
    back,
    stops,
    kinds,
    spreads: got.spreads.length,
    outs: got.outs.length,
    heard: heard.map(({ at, title }) => ({ at, title })),
  };
  close();
  work.postMessage('end');
  run('docker', ['logs', '--tail', '40', 'launch-other-machine'], { allow: true });
}

const clockBefore = (clock, minutes) => {
  const [h, m, sec] = clock.split(':').map(Number);
  const at = h * 60 + m - minutes;
  return [Math.floor(at / 60), at % 60, sec].map((n) => String(n).padStart(2, '0')).join(':');
};

async function offSwitch({ note, fail, got }) {
  const from = Date.now();
  if (!(await later('stop-orders', 'the rehearsal of the off switch'))) return fail('the off switch did not go on');
  const typed = Date.now();
  await pause(45_000);
  const since = got.asked.filter((one) => one.from > typed);
  const opens = since.filter((one) => one.asked === 'enter');
  const isStopped = (one) => /new_orders_stopped/.test(`${one.lost} ${one.outcome?.refusal?.code}`);
  const through = opens.filter((one) => one.outcome?.accepted);
  const closes = since.filter((one) => one.asked === 'close' && one.outcome?.accepted);
  if (!(await later('allow-orders'))) fail('the off switch did not go off');
  await pause(45_000);
  const again = got.asked.some((one) => one.from > typed + 45_000 && one.asked === 'enter' && one.outcome?.accepted);
  if (through.length) fail(`${through.length} new orders went out after the off switch was on`);
  if (!opens.some(isStopped)) fail('with the off switch on no new order was refused');
  if (!closes.length) fail('with the off switch on nobody could close anything');
  if (!again) fail('after the off switch went off nobody could open anything');
  if (!through.length && again)
    await note(
      `the off switch took ${s(typed - from)}; while it stood ${opens.length} new orders were refused and ${closes.length} closing ones went through; after it people opened trades again`,
    );
}

/** Trading died while people pressed: how long the slowest of them had to wait for a yes or no, and how much of it only because nobody knew that the sender was dead. */
async function longestWait({ got, dead, inside, note, fail }) {
  const over = got.asked.filter((one) => one.from < dead && one.from + one.ms > dead);
  const slowest = (all, what) => Math.max(0, ...all.map((one) => one[what]));
  if (!inside || !over.length) return fail('nobody was in the middle of an order when svc-trade died, so this day says nothing about it');
  const held = slowest(over, 'held');
  const calm = got.asked.filter((one) => one.from + one.ms < dead);
  await note(
    `${over.length} people had pressed and heard nothing yet when svc-trade died, ${inside} of their orders were on the way out; the slowest waited ${s(slowest(over, 'ms'))} for a yes or no, and ${s(held)} of that only because the dead process still held their order; before that the slowest press of the day took ${s(slowest(calm, 'ms'))}`,
  );
  if (over.some((one) => one.lost)) fail(`${over.filter((one) => one.lost).length} of them never got a yes or no`);
  if (held > HELD_AT_MOST) fail(`a dead process held somebody's order for ${s(held)} after trading was back`);
}

/** Each stop against the prices that were really there: did it go off when it had to, at what price, for all of it. */
async function everyStop({ got, moved, note, fail, lost, back }) {
  const venue = await exchangeId();
  const idOf = (key) => `0x${createHash('sha256').update(`${venue}\0${key}`).digest('hex').slice(0, 32)}`;
  const rows = [];
  for (const { trade, accepted } of got.trades) {
    const exit = trade.exits.find((one) => one.role === 'stop_loss');
    if (!accepted || !exit) continue;
    const orders = await record(trade.owner, '/order-history');
    const fills = await record(trade.owner, '/fills', { since: new Date(0).toISOString() });
    const placed = orders.find((one) => one.order.venueClientOrderId === idOf(exit.key));
    const entered = fills.filter((one) => one.venueClientOrderId === idOf(`${trade.key}:entry`));
    const mine = fills.filter((one) => one.venueClientOrderId === idOf(exit.key));
    if (!placed) {
      fail(`a stop that was taken is not at the exchange: ${exit.key}`);
      continue;
    }
    if (!entered.length) continue;
    const since = Math.max(...entered.map((one) => Date.parse(one.filledAt)));
    const sells = trade.side === 'buy';
    let trigger = Number(exit.price);
    const before = moved.findLast((one) => one.symbol === trade.symbol && one.at <= since);
    let best = before?.price ?? trade.near;
    let due = null;
    for (const one of moved.filter((each) => each.symbol === trade.symbol && each.at > since)) {
      if (exit.trail) {
        best = sells ? Math.max(best, one.price) : Math.min(best, one.price);
        trigger = best * (1 + (sells ? -1 : 1) * (Number(exit.trail.retracement) / 100));
      }
      if (sells ? one.price <= trigger : one.price >= trigger) {
        due = one;
        break;
      }
    }
    const { order } = placed;
    const fired = order.trigger?.triggeredAt ? Date.parse(order.trigger.triggeredAt) : null;
    const size = sum(mine.map((one) => one.amount));
    const left =
      units(trade.amount) -
      sum(
        fills
          .filter((one) => trade.exits.some((each) => each.role === 'take_profit' && idOf(each.key) === one.venueClientOrderId))
          .map((one) => one.amount),
      );
    const price =
      size > 0n
        ? Number(mine.reduce((total, one) => total + units(one.price) * (units(one.amount) / 10n ** 10n), 0n) / (size / 10n ** 10n)) / 1e18
        : null;
    const closed = got.asked.some((one) => one.asked === 'close' && one.owner === trade.owner && one.from > since && one.outcome?.accepted);
    rows.push({
      owner: trade.owner,
      symbol: trade.symbol,
      side: trade.side,
      kind: exit.trail ? 'trailing' : trade.exits.length > 1 ? 'with targets' : 'plain',
      trigger: Number(trigger.toPrecision(6)),
      due: due && { at: due.at, clock: due.clock, price: due.price },
      fired,
      late: due && fired ? fired - due.from : null,
      price,
      slip: price && ((sells ? trigger - price : price - trigger) / trigger) * 100,
      order: order.venueOrderId,
      fillIds: mine.map((one) => one.fillId),
      filledAt: mine.length ? Date.parse(mine.at(-1).filledAt) : null,
      gone: fired !== null && fired >= lost && fired <= back,
      status: order.status,
      closed,
    });
    const where = `${exit.key} (${trade.symbol}, ${trade.side}, trigger ${trigger})`;
    if (fired && size !== left && !closed) fail(`a stop did not sell all of it: ${where} closed ${size} of ${left}`);
    if (due && !fired && !closed && left > 0n)
      fail(
        `a stop did not go off: ${where} was due at ${due.clock} at ${due.price}; the exchange says ${order.status}, ${order.trigger?.state}`,
      );
    if (!due && fired) fail(`a stop went off although the price was never there: ${where} at ${order.trigger.triggeredAt}`);
    if (due && fired && Math.abs(fired - due.from) > 5_000) fail(`a stop went off ${s(fired - due.from)} after its price: ${where}`);
  }
  const fired = rows.filter((one) => one.fired);
  const waits = rows.filter((one) => !one.fired && !one.closed);
  note(
    `${rows.length} stops stood at the exchange; ${fired.length} went off, ${fired.filter((one) => one.gone).length} of them while our machine was gone; ${waits.length} still wait because their price never came`,
  );
  if (fired.length) {
    const late = fired.flatMap((one) => one.late ?? []);
    const slips = fired.map((one) => one.slip);
    note(
      `from the price to the stop: half within ${s(middle(late))}, the slowest ${s(Math.max(...late))}; they sold ${middle(slips).toFixed(2)} % past their trigger in the middle, ${Math.max(...slips).toFixed(2)} % at worst`,
    );
  } else fail('in a crash like this one not one stop went off');
  // Whoever had a stop holds nothing once it went off, and nothing of theirs is left to go off later.
  for (const owner of new Set(fired.map((one) => one.owner))) {
    if (got.asked.filter((one) => one.owner === owner && one.asked === 'enter').length > 1) continue;
    const [held, open] = [await record(owner, '/positions'), await record(owner, '/open-orders')];
    if (held.length || open.length)
      fail(
        `after their stop ${owner} still has ${held.length} positions and ${open.length} orders: ${JSON.stringify([held, open]).slice(0, 500)}`,
      );
  }
  for (const one of got.spreads) {
    const fills = await record(one.owner, '/fills', { since: new Date(0).toISOString() });
    const way = (side) => sum(fills.filter((each) => each.side === side).map((each) => each.amount));
    const [opens, closes] = one.side === 'buy' ? [way('buy'), way('sell')] : [way('sell'), way('buy')];
    const held = await record(one.owner, '/positions');
    const stops = (await record(one.owner, '/open-orders')).filter((each) => (each.order ?? each).trigger?.role === 'stop_loss');
    if (opens > units(one.totalQty)) fail(`an order over time sent more than was asked: ${opens} of ${one.totalQty}`);
    if (held.length && !stops.length) fail(`an order over time left ${held[0].size} open without its stop (${one.owner})`);
    if (opens === 0n) fail(`an order over time sent nothing (${one.owner})`);
    rows.push({
      owner: one.owner,
      kind: 'over time',
      symbol: one.symbol,
      asked: one.totalQty,
      opened: String(opens),
      closed: String(closes),
      held: held.length,
    });
  }
  const spread = rows.filter((one) => one.kind === 'over time');
  if (spread.length)
    note(
      `${spread.length} orders over time: ${spread.filter((one) => one.closed !== '0').length} were closed by their stop, ${spread.filter((one) => one.held).length} still stand, each with its stop`,
    );
  return rows;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function everyScreen({ ask, got, note, fail }) {
  const seen = await ask('screens');
  let wrong = 0;
  for (const { owner } of got.came) {
    const mine = seen[owner];
    if (!mine) {
      wrong += 1;
      fail(`${owner} has no screen`);
      continue;
    }
    const [positions, open, summary, history] = await Promise.all(
      ['/positions', '/open-orders', '/account-summary', '/order-history'].map((path) => record(owner, path)),
    );
    const plain = (list) =>
      Array.isArray(list)
        ? list.map(({ symbol, side, size, entryPrice, unrealisedPnl }) => ({ symbol, side, size, entryPrice, unrealisedPnl }))
        : list;
    const ids = (list) => (Array.isArray(list) ? list : (list?.orders ?? [])).map((one) => (one.order ?? one).venueOrderId).sort();
    const states = (list) =>
      (Array.isArray(list) ? list : (list?.orders ?? []))
        .map((one) => one.order ?? one)
        .map((one) => `${one.venueOrderId} ${one.status} ${one.filled}`)
        .sort();
    for (const [what, here, real] of [
      ['positions', plain(mine.positions), plain(positions)],
      ['open orders', ids(mine.open), ids(open)],
      ['money', mine.summary.equity, summary.equity],
      ['orders', states(mine.history), states(history)],
    ])
      if (!same(here, real)) {
        wrong += 1;
        if (wrong <= 10)
          fail(
            `the screen of ${owner} says other ${what} than the exchange: ${JSON.stringify(here).slice(0, 300)} / ${JSON.stringify(real).slice(0, 300)}`,
          );
      }
  }
  if (!wrong)
    note(`the screens of all ${got.came.length} people say exactly what the exchange holds: trades, orders, their history and their money`);
}

async function everyCent({ got, note, fail, without = null }) {
  let wrong = 0;
  let all = 0n;
  for (const { owner } of got.came) {
    const fills = (await record(owner, '/fills', { since: new Date(0).toISOString() })).slice(owner === without ? 1 : 0);
    const [{ equity }, open] = [await record(owner, '/account-summary'), await record(owner, '/positions')];
    const left = await record(owner, '/departures');
    const paid = await record(owner, '/funding-payments', { since: new Date(0).toISOString() });
    const should =
      START +
      sum(fills.map((one) => one.settledPnl ?? one.realisedPnl ?? '0')) +
      sum(fills.map((one) => one.settlementAdjustment ?? '0')) -
      sum(fills.map((one) => one.venueFee)) -
      sum(fills.map((one) => one.builderFee)) +
      sum(open.map((one) => one.unrealisedPnl)) +
      sum(paid.map((one) => one.amount)) -
      sum(left.map((one) => one.amount)) -
      sum(left.map((one) => one.accountFee ?? '0'));
    all += units(equity);
    if (units(equity) !== should) {
      wrong += 1;
      if (wrong <= 10)
        fail(
          `${owner} has ${equity} at the exchange, and their day adds up to ${dollars(should)}; ${fills.length} fills, ${paid.length} funding payments, ${left.length} withdrawals`,
        );
    }
  }
  if (!wrong)
    note(
      `every person's money adds up to the last digit: ${got.came.length} people began with ${dollars(START)} each and have ${dollars(all)} together`,
    );
}

async function nothingTwice({ got, note, fail }) {
  const venue = await exchangeId();
  const idOf = (key) => `0x${createHash('sha256').update(`${venue}\0${key}`).digest('hex').slice(0, 32)}`;
  let [wrong, orders, unanswered, unsent] = [0, 0, 0, 0];
  for (const { owner, kind } of got.came) {
    const ids = (await record(owner, '/order-history')).map(({ order }) => order.venueClientOrderId);
    orders += ids.length;
    const mine = got.asked.filter((one) => one.owner === owner);
    const known = new Map();
    for (const one of mine) {
      const trade = got.trades.find(({ trade }) => trade.key === one.key)?.trade;
      const keys = trade?.exits.length ? [`${one.key}:entry`, ...trade.exits.map((each) => each.key)] : [one.key];
      for (const key of keys) known.set(idOf(key), key);
      const times = ids.filter((id) => id === idOf(keys[0])).length;
      if (one.lost && one.sent) unanswered += 1;
      if (one.lost && !one.sent) unsent += 1;
      const should = one.lost ? (one.sent ? times : 0) : one.outcome.accepted ? 1 : 0;
      if (times > 1 || times !== should) {
        wrong += 1;
        fail(
          `${keys[0]} was ${one.lost ? (one.sent ? 'never answered' : 'never sent') : one.outcome.accepted ? 'accepted' : `refused (${one.outcome.refusal?.code})`}, and the exchange has it ${times} times`,
        );
      }
    }
    if (new Set(ids).size !== ids.length) fail(`the exchange has one order of ${owner} more than once`);
    // The pieces of an order over time are sent by our own key and have names of their own.
    const strange = ids.filter((id) => id && !known.has(id));
    if (kind !== 'spread' && strange.length) {
      wrong += 1;
      fail(`the exchange has ${strange.length} orders that ${owner} never asked for`);
    }
  }
  if (!wrong)
    note(
      `${orders} orders are at the exchange, each once and each asked for; ${unanswered} presses ended without an answer and none of them went out twice; ${unsent} were refused or given up before anything was sent, and none of those is there`,
    );
}

async function everyPayout({ got, note, fail }) {
  const arrived = async (owner) => {
    const data = `0x70a08231${owner.slice(2).padStart(64, '0')}`;
    const { result } = await there('/chain/', {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: '0x000000000000000000000000000000000000d011', data }, 'latest'],
    });
    return BigInt(result) * 10n ** 12n;
  };
  let good = 0;
  for (const { owner, amount, accepted, why, key } of got.outs) {
    if (!accepted) {
      fail(`a withdrawal was refused: ${key} ${JSON.stringify(why)}`);
      continue;
    }
    // The exchange keeps one dollar of each.
    const should = units(amount) - units('1');
    for (let tries = 0; tries < 120 && (await arrived(owner)) !== should; tries += 1) await pause(500);
    if ((await arrived(owner)) !== should)
      fail(`${amount} was taken out and ${dollars(await arrived(owner))} reached the wallet instead of ${dollars(should)}: ${key}`);
    else good += 1;
  }
  if (got.outs.length && good === got.outs.length)
    note(
      `${good} people took out ${dollars(sum(got.outs.map((one) => one.amount)))} together, and each amount is in their wallet on the chain, once and to the cent`,
    );
}

/**
 * For every stop that went off our server has to create a notification, also for one that went off while we were gone. Measured is the time from its last
 * fill to that row. No customer's phone is part of this: only the founders' alarms are received here.
 */
async function told({ stops, note, fail, back }) {
  const fired = stops.filter((one) => one.fired);
  const read = () =>
    sql(
      `SELECT params->>'order', extract(epoch FROM created_at) * 1000, params::text FROM notify.notifications WHERE kind = 'trade.fill' AND params->>'exit' = 'stop_loss'`,
    );
  const asked = Date.now();
  const hears = (rows, one) =>
    rows.filter(([order, , params]) => one.fillIds.some((id) => params.includes(`"${id}"`)) || (order ?? '').endsWith(`:${one.order}`));
  let rows = read();
  while (fired.some((one) => !hears(rows, one).length) && Date.now() - asked < 20 * 60_000) {
    await pause(5_000);
    rows = read();
  }
  const waits = [];
  for (const one of fired) {
    const mine = hears(rows, one);
    one.told = mine.length ? Math.min(...mine.map(([, at]) => Number(at))) - one.filledAt : null;
    if (!mine.length) fail(`no notification created for ${one.owner}, whose stop went off at ${new Date(one.fired).toISOString()}`);
    else waits.push(one.told);
  }
  if (waits.length !== fired.length || !waits.length) return;
  const gone = fired.filter((one) => one.gone);
  const last = Math.max(...gone.map((one) => one.filledAt + one.told - back));
  const after = gone.length
    ? `${gone.length} of them went off while we were gone, and the last of those was created ${last > 0 ? `${s(last)} after the door was open again` : 'before the door was open again'}`
    : 'none of them went off while we were gone';
  note(
    `notifications created for all ${fired.length} stops that went off: half within ${s(middle(waits))} of their last fill, the last after ${s(Math.max(...waits))}; ${after}. Whether a customer's phone got one isn't measured here`,
  );
}

const booked = () =>
  sum(
    sql(
      `SELECT e.amount FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id WHERE t.reason = 'trade.builder_fee.earned' AND e.direction = 'credit'`,
    ).flat(),
  );

/** The same questions once more with a mistake planted for each. One that doesn't see its mistake is worth nothing. */
async function planted({ got, moved, lost, back, note, fail }) {
  const quiet = () => {};
  const sees = async (what, words, look) => {
    const said = [];
    await look((one) => said.push(one));
    if (!said.some((one) => one.includes(words))) fail(`planted, and nobody saw it: ${what}`);
    return what;
  };
  const people = new Set(got.came.filter((one) => one.kind !== 'spread').map((one) => one.owner));
  const real = got.asked.find((one) => one.outcome?.accepted && people.has(one.owner));
  const fired = got.trades.find((one) => one.accepted && one.trade.exits.some((each) => each.role === 'stop_loss' && !each.trail));
  const before = booked();
  const seen = [
    await sees('an order that nobody asked for', 'never asked for', (say) =>
      nothingTwice({ got: { ...got, asked: got.asked.filter((one) => one !== real) }, note: quiet, fail: say }),
    ),
    await sees('an order that got lost', 'the exchange has it 0 times', (say) =>
      nothingTwice({ got: { ...got, asked: [...got.asked, { ...real, key: `${real.key}:lost` }] }, note: quiet, fail: say }),
    ),
    await sees("one fill missing in a person's day", 'adds up to', (say) =>
      everyCent({ got: { ...got, came: got.came.filter((one) => one.owner === real.owner) }, note: quiet, fail: say, without: real.owner }),
    ),
    await sees('a stop that is not where it was asked for', 'is not at the exchange', (say) => {
      const exits = fired.trade.exits.map((one) => ({ ...one, key: `${one.key}:lost` }));
      const trades = [{ ...fired, trade: { ...fired.trade, exits } }];
      return everyStop({ got: { ...got, trades, spreads: [] }, moved, lost, back, note: quiet, fail: say });
    }),
  ];
  // The last one changes the ledger itself, so nothing is asked after it.
  sql(
    `SET session_replication_role = replica; DELETE FROM ledger.ledger_entries WHERE tx_id = (SELECT id FROM ledger.ledger_tx WHERE reason = 'trade.builder_fee.earned' ORDER BY seq LIMIT 1);`,
  );
  if (booked() === before) fail('planted, and nobody saw it: a fee lost from our ledger');
  else note(`planted, and each was seen: ${[...seen, 'a fee lost from our ledger'].join(', ')}`);
}

/** Which trades the leaders' desk never heard of. */
async function unknownToTheDesk(got) {
  const knows = new Set(sql(`SELECT cloid FROM partner_desk.order_intents`).map(([id]) => id));
  const lacks = [];
  for (const { owner } of got.came)
    for (const one of await record(owner, '/fills', { since: new Date(0).toISOString() }))
      if (units(one.builderFee) > 0n && !knows.has(one.venueClientOrderId)) lacks.push(`${one.filledAt} ${owner} fee ${one.builderFee}`);
  return lacks.length === 0 ? '' : ` Trades their desk doesn't know: ${lacks.slice(0, 20).join(', ')}`;
}

async function ourFee({ got, head, note, fail }) {
  let whole = 0n;
  for (const { owner } of got.came)
    whole += sum((await record(owner, '/fills', { since: new Date(0).toISOString() })).map((one) => one.builderFee));
  const totals = async (builder) => {
    const { value } = (await there('/exchange/builder-totals', { builder })).value;
    return sum(value.assets.map((one) => one.earned));
  };
  const [ours, theirs] = [await totals('0x116d8f7751e72306d499dd61ae826e46a726c632'), await totals(head.owner)];
  if (ours + theirs !== whole)
    fail(`the exchange took ${dollars(whole)} in our name and gave ${dollars(ours)} to us and ${dollars(theirs)} to the leader`);
  // The last fee comes after a whole round over everybody who trades.
  const asked = Date.now();
  while (booked() !== ours && Date.now() - asked < 12 * 60_000) await pause(5_000);
  if (booked() !== ours) {
    const lines = sql(`SELECT status, count(*), sum(amount) FROM trade.venue_builder_fees GROUP BY 1 ORDER BY 1`);
    fail(
      `the exchange holds ${dollars(ours)} for us and our ledger says ${dollars(booked())}; fees as trading knows them: ${lines.map((one) => one.join(' ')).join(', ')}`,
    );
    console.log(compose(['logs', '--no-log-prefix', '--tail', '80', 'svc-trade']).stdout);
  } else {
    // What trading found again at the exchange after the loss, by its own word. Without one, this day doesn't show that it can.
    const log = compose(['logs', '--no-log-prefix', 'svc-trade'], { quiet: true }).stdout;
    const found = [...log.matchAll(/"forgotten":(\d+)/g)].reduce((all, [, count]) => all + Number(count), 0);
    note(
      `our fee of ${dollars(ours)} is in the ledger to the last digit, ${s(Date.now() - asked)} after the day closed; ${found} trades of it were on orders that the restored database had forgotten`,
    );
  }
  for (const [asset, off] of sql(
    `SELECT asset_id, sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END) FROM ledger.ledger_entries GROUP BY 1 HAVING sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0`,
  ))
    fail(`the ledger is off by ${off} ${asset}`);
  const from = new Date(Date.now()).toISOString().slice(0, 10);
  let closed = await there(`/desk/v1/desks/${head.id}/close-today`, {}, { key: head.key });
  // An order that got no answer when the machine was lost is waited for, and the desk says until when: a quarter of an hour.
  const pressed = Date.now();
  if (closed.state !== 'closed') note(`the leader closes their day, and it waits: "${closed.words}"`);
  while (closed.state !== 'closed' && Date.now() - pressed < 25 * 60_000) {
    await pause(5_000);
    closed = await there(
      `/desk/v1/desks/${head.id}/statement?from=${from}&to=${new Date(Date.parse(from) + 86_400_000).toISOString().slice(0, 10)}`,
      undefined,
      { key: head.key },
    );
  }
  if (closed.state !== 'closed') {
    for (const text of [
      `SELECT state, settled, size_unsure, placed_elsewhere, signed_body IS NULL, count(*) FROM partner_desk.order_intents GROUP BY 1, 2, 3, 4, 5`,
      `SELECT min(agreed_to_ms), max(agreed_to_ms), count(*) FROM partner_desk.accounts`,
      `SELECT period, state, by_hand FROM partner_desk.statements`,
    ])
      console.log(
        sql(text)
          .map((one) => one.join(' '))
          .join('\n'),
      );
    console.log(compose(['logs', '--no-log-prefix', '--tail', '40', 'svc-partner-desk']).stdout);
    return fail(`the leader's day does not close: ${closed.words}`);
  }
  if (units(closed.earned) !== theirs)
    fail(
      `the exchange gave the leader ${dollars(theirs)}, and their statement says ${closed.earned} earned and ${closed.recipients[0]?.credited} credited (${closed.result}): ${closed.words}${await unknownToTheDesk(got)}`,
    );
  else
    note(
      `the leader's statement says ${dollars(theirs)}, exactly what the exchange gave them (${closed.result}), ${s(Date.now() - pressed)} after they closed their day; ours and theirs together are the whole fee of ${dollars(whole)}`,
    );
}

export const seedOf = (text) => (/^\d+$/.test(text ?? '') ? Number(text) : randomBytes(4).readUInt32LE());
