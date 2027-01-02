// A bad day while people trade: a service dies in the middle of an order, the database dies, the machine goes off and comes
// back, a new version goes in and out, and the machine is lost and comes back to a chosen minute. After each the exchange's record, our
// journal and our ledger have to say the same about every order and every cent. The exchange never stops, as in real life.
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, rmSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { keep, logsKeepQuiet } from './logs.mjs';
import { ownMoney } from './own-money.mjs';
import { MARKET, Person, onRecord } from './person.mjs';
import { OUTSIDE as KEPT } from './settings.mjs';
import { ROOT, compose, exchange, files, healthy, host, onHost, pause, read, run, said, services, weight } from './stack.mjs';

const OUTSIDE = ['outside', 'mail'];
const units = (text) => {
  const [whole, frac = ''] = String(text).replace('-', '').split('.');
  return (String(text).startsWith('-') ? -1n : 1n) * BigInt(whole + frac.padEnd(18, '0'));
};
const sum = (all) => all.reduce((total, one) => total + units(one), 0n);
export const sql = (text) =>
  compose(['exec', '-T', 'postgres', 'psql', '-XAtq', '-F', '\t', '-U', 'intafaced', '-d', 'intafaced', '-v', 'ON_ERROR_STOP=1'], {
    input: text,
  })
    .stdout.trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));

/** Our fees are read three accounts a minute, as the exchange limits what one address may ask. So the last one is in our books after a whole round. */
const ROUND = 300;

/**
 * Everything that doesn't add up between what people asked, what the exchange has, our journal and our ledger. `patience`: how many seconds the
 * last fee may take to reach the ledger. It has to arrive to the last digit, and a look at something else needn't wait for it.
 */
export async function wrongs(people, told, patience = 45) {
  const wrong = [];
  const { venue } = await exchange('/venue');
  const idOf = (key) => `0x${createHash('sha256').update(`${venue.id}\0${key}`).digest('hex').slice(0, 32)}`;
  const kept = new Map(
    sql(
      `SELECT business_key, last_outcome->>'definite', last_outcome->>'accepted' FROM trade.user_venue_actions WHERE kind = 'place_order'`,
    ).map(([key, ...said]) => [key, said.join()]),
  );
  let fees = 0n;
  for (const { owner } of people) {
    const there = (await onRecord(owner, '/order-history')).map(({ order }) => order.venueClientOrderId);
    const asked = told.filter((one) => one.owner === owner);
    for (const { key, outcome, lost, forgotten } of asked) {
      const times = there.filter((id) => id === idOf(key)).length;
      if (lost) wrong.push(`${key} never got a yes or no (${lost}); the exchange has it ${times} times`);
      else if (outcome.accepted && times !== 1) wrong.push(`${key} was accepted and the exchange has it ${times} times`);
      else if (!outcome.accepted && times > 0) wrong.push(`${key} was refused (${outcome.refusal?.code}) and the exchange has it`);
      if (!lost && !forgotten && kept.get(key) !== `true,${outcome.accepted}`)
        wrong.push(`our journal says "${kept.get(key)}" about ${key}, the person was told ${outcome.accepted ? 'yes' : 'no'}`);
    }
    const ids = new Set(asked.map((one) => idOf(one.key)));
    for (const id of there) if (!ids.has(id)) wrong.push(`the exchange has an order ${id} that ${owner} never asked for`);
    const fills = await onRecord(owner, '/fills', { since: new Date(0).toISOString() });
    fees += sum(fills.map((one) => one.builderFee));
    const [{ equity }, open] = [await onRecord(owner, '/account-summary'), await onRecord(owner, '/positions')];
    const should =
      units('10000') +
      sum(fills.map((one) => one.realisedPnl ?? '0')) -
      sum(fills.map((one) => one.venueFee)) -
      sum(fills.map((one) => one.builderFee)) +
      sum(open.map((one) => one.unrealisedPnl ?? '0'));
    if (units(equity) !== should) wrong.push(`${owner} has ${equity} at the exchange, and their trades add up to ${should} of 10^-18`);
  }
  // Our own fee is the one money of ours in this: every cent of it has to reach the ledger, once.
  const earned = () =>
    sum(
      sql(
        `SELECT e.amount FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id WHERE t.reason = 'trade.builder_fee.earned' AND e.direction = 'credit'`,
      ).flat(),
    );
  const asked = Date.now();
  while (earned() !== fees && Date.now() - asked < patience * 1000) await pause(1000);
  const waited = Math.round((Date.now() - asked) / 1000);
  if (earned() !== fees) wrong.push(`the exchange took ${fees} of 10^-18 for us and the ledger has ${earned()}`);
  for (const [asset, off] of sql(
    `SELECT asset_id, sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END) FROM ledger.ledger_entries GROUP BY 1 HAVING sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0`,
  ))
    wrong.push(`the ledger is off by ${off} ${asset}`);
  // Every post names the one before it, so one that is gone breaks the chain. Its numbers may skip: a database that died does that.
  const [[count, broken, whole]] = sql(
    `WITH posts AS (SELECT seq, hash, previous_hash, lag(hash) OVER (ORDER BY seq) AS before FROM ledger.ledger_tx)
     SELECT count(*), count(*) FILTER (WHERE previous_hash IS DISTINCT FROM before),
            (SELECT t.hash = (SELECT p.hash FROM posts p ORDER BY p.seq DESC LIMIT 1) FROM ledger.chain_tip t) FROM posts`,
  );
  if (broken !== '0' || whole !== 't') wrong.push(`the ledger's chain is broken: ${broken} of ${count} posts, and its tip fits: ${whole}`);
  return { wrong, orders: told.length, fees, waited, posts: Number(count) };
}

/** Ends the main process of these containers the hard way, as when the power goes; docker's own restart rule brings them back. */
export function kill(names) {
  const ids = names.map((name) => compose(['ps', '-q', name], { quiet: true }).stdout.trim()).filter(Boolean);
  const pids = run('docker', ['inspect', '--format', '{{.State.Pid}}', ...ids], { quiet: true })
    .stdout.split('\n')
    .filter((pid) => Number(pid) > 0);
  run('sudo', ['kill', '-9', ...pids]);
}

export async function badDay({ note, fail, ca }) {
  await exchange('/test/switches', { weightBudgetPerMinute: 10_000_000 });
  const lasting = services()
    .filter((name) => !OUTSIDE.includes(name))
    .filter((name) => !/migrate|streams/.test(name));
  const told = [];
  let people;
  const work = new Worker(new URL('./traders.mjs', import.meta.url), {
    workerData: { ca, people: 6, tag: randomBytes(3).toString('hex') },
  });
  const ready = new Promise((yes, no) => {
    work.on('error', (err) => (fail(`the people who trade broke off: ${err.message}`), no(err)));
    work.on('message', (one) => (one.ready ? yes(one.ready) : one.key ? told.push(one) : null));
  });
  const over = new Promise((yes) => work.on('exit', yes));
  people = await ready;
  for (const { email, password, cookies } of people) {
    keep('an e-mail address', email);
    keep('a password', password);
    for (const [name, one] of Object.entries(cookies)) keep(`the cookie ${name}`, one.slice(name.length + 1));
  }
  note(`${people.length} people signed up, connected a wallet and trade, about ${people.length * 2} orders a second`);
  await pause(10_000);

  const scene = async (words, act, { apart = 20_000 } = {}) => {
    const from = Date.now();
    await act();
    await pause(3_000); // docker needs a moment to see that somebody is gone
    const broken = await healthy(lasting, 240, { patient: true });
    for (const one of broken) {
      fail(`${one.name} did not come back after ${words}: ${JSON.stringify(one)}`);
      console.log(said(one.name));
    }
    await pause(apart);
    const during = told.filter((one) => one.from + one.ms >= from);
    const longest = Math.max(0, ...during.map((one) => one.ms));
    const lost = during.filter((one) => one.lost).length;
    note(
      `${words}: healthy again after ${Math.round((Date.now() - from - apart) / 1000)} s; the longest wait for one order was ${(longest / 1000).toFixed(1)} s; ${during.length} orders asked, ${lost} without an answer`,
    );
    for (const words of new Set(during.flatMap((one) => (one.lost ? [one.lost.replace(/0x[0-9a-f]+(:\d+)?/g, '…')] : []))))
      console.log(`  ${words}`);
    if (during.length === 0) fail(`nobody could trade any more after ${words}`);
  };
  await scene('svc-trade dies in the middle of orders', () => kill(['svc-trade']));
  await scene('the public door, sign-in, the wallet service and the ledger die one after another', async () => {
    for (const name of ['svc-edge', 'svc-identity', 'svc-protocol', 'svc-ledger']) {
      kill([name]);
      await pause(8_000);
    }
  });
  await scene('the database dies', () => kill(['postgres']));
  await scene('the message bus dies', () => kill(['nats']));
  await scene('the whole machine goes off and comes back', () => kill(lasting));

  // Before new containers take the place of these: a service that dies in the middle of something writes more than usual.
  logsKeepQuiet({ note, fail });

  // A new version with a new table in the database, one that can't start, and then the old one again.
  run('docker', ['tag', 'intafaced/app:dev', 'intafaced/app:before']);
  const make = (version, ...steps) =>
    run('docker', ['build', '-q', '-t', `intafaced/app:${version}`, '-'], {
      input: ['FROM intafaced/app:before', `ENV LAUNCH_VERSION=${version}`, ...steps, ''].join('\n'),
    });
  make('next', "RUN echo 'CREATE TABLE trade.launch_rehearsal (id int);' > services/svc-trade/drizzle/29990101000000_launch_rehearsal.sql");
  make('broken', 'RUN rm services/svc-notify/dist/index.js');
  const put = (version) => {
    run('docker', ['tag', `intafaced/app:${version}`, 'intafaced/app:dev']);
    return run('node', ['tooling/host/new-version.mjs', ...files()], { allow: true }).ok;
  };
  await scene('a new version goes in, one service at a time', () => (put('next') ? null : fail('the new version did not go in')));
  await scene('a version that cannot start is turned back', () => {
    if (put('broken')) return fail('a version that cannot start went in');
    const now = (name) => run('docker', ['inspect', '-f', '{{.Image}}', read('ps', '-aq', name).trim()], { quiet: true }).stdout.trim();
    const wanted = run('docker', ['image', 'inspect', '-f', '{{.Id}}', 'intafaced/app:next'], { quiet: true }).stdout.trim();
    const other = ['svc-edge', 'svc-identity', 'svc-notify', 'svc-trade', 'svc-ws'].filter((name) => now(name) !== wanted);
    return other.length ? fail(`after it two versions run side by side: ${other.join(', ')}`) : null;
  });
  // As somebody on the host does it, with the commit this rehearsal was checked out at: the images are built anew from it.
  await scene('the host is told to go to a commit, and the old version comes back, one service at a time', () =>
    onHost('version', host().commit).ok ? null : fail('the old version did not come back'),
  );
  note(`while they trade the machine holds ${weight()}`);
  await offSwitch({ note, fail, told });

  work.postMessage('stop');
  await over;
  const after = await wrongs(people, told, ROUND);
  for (const words of after.wrong.slice(0, 20)) fail(words);
  if (!after.wrong.length)
    note(
      `all ${after.orders} orders of the day are at the exchange exactly once or were refused, our journal says the same, and our fee of ${after.fees} of 10^-18 USDC is in the ledger to the last digit ${after.waited} s later (${after.posts} posts)`,
    );

  // Planted: an order lost while a service restarts, and one that nobody asked for. A check that can't see them is worth nothing.
  const gone = told.findLast((one) => one.outcome?.accepted);
  if (!gone) throw new Error('not one order was accepted all day, so there is nothing to plant');
  const [[row]] = sql(`SELECT to_jsonb(one) FROM trade.user_venue_actions one WHERE business_key = '${gone.key}'`);
  sql(`SET session_replication_role = replica; DELETE FROM trade.user_venue_actions WHERE business_key = '${gone.key}';`);
  const planted = await wrongs(
    people,
    told.filter((one) => one !== told.find((other) => other.outcome?.accepted)),
  );
  if (planted.wrong.some((words) => words.includes(gone.key)) && planted.wrong.some((words) => words.includes('never asked for')))
    note('planted: an order lost from our journal and an order nobody asked for are both caught');
  else fail('the planted lost order was not caught');
  sql(
    `SET session_replication_role = replica; INSERT INTO trade.user_venue_actions SELECT * FROM jsonb_populate_record(NULL::trade.user_venue_actions, $row$${row}$row$::jsonb);`,
  );

  await lost({ note, fail, people, told });
}

/** From the one command on the host until the first new order is refused, while everybody goes on trading; and every way out stays open. */
async function offSwitch({ note, fail, told }) {
  const from = Date.now();
  if (!onHost('stop-orders', 'the rehearsal of the off switch').ok) return fail('the off switch did not go on');
  const typed = Date.now();
  await pause(15_000);
  const since = told.filter((one) => one.from > typed);
  const isNew = ({ asked }) => !asked.closes;
  const through = since.filter((one) => isNew(one) && one.outcome?.accepted);
  const first = told.find(
    (one) => one.from >= from && isNew(one) && /new_orders_stopped/.test(`${one.lost} ${one.outcome?.refusal?.code}`),
  );
  const closed = since.filter((one) => !isNew(one) && one.outcome?.accepted);
  if (!onHost('allow-orders').ok) fail('the off switch did not go off');
  await pause(5_000);
  const again = told.some((one) => one.from > typed + 15_000 && isNew(one) && one.outcome?.accepted);
  if (through.length) fail(`${through.length} new orders went out after the off switch was on`);
  if (!first) fail('with the off switch on no new order was refused');
  if (!again) fail('after the off switch went off nobody could open anything');
  // Whoever had nothing open is refused by the exchange; that a position can be closed is what has to be seen.
  if (!closed.length) fail('with the off switch on nobody could close anything');
  // A refused order never reached the exchange and has no line in our journal: it is no order of the day.
  for (const one of told) if (/new_orders_stopped/.test(one.lost ?? '')) one.stopped = true;
  told.splice(0, told.length, ...told.filter((one) => !one.stopped));
  if (first && !through.length)
    note(
      `the off switch: one command, and the first new order was refused ${((first.from + first.ms - from) / 1000).toFixed(1)} s after it was typed; no new one went out in the 15 s it stood, ${closed.length} closing orders did, and after it people opened trades again`,
    );
}

/** Every container, disk, setting and image of ours is gone at once. Only who is outside goes on, and the founders still hold their sheet. */
export function takeAway(outside) {
  copyFileSync(`${ROOT}/.env.d/recovery-sheet.txt`, `${KEPT}/recovery-sheet.txt`);
  const ours = services().filter((name) => !outside.includes(name));
  kill(ours);
  compose(['rm', '-sf', ...ours], { quiet: true });
  const disks = run('docker', ['volume', 'ls', '-q', '--filter', 'name=intafaced_'], { quiet: true }).stdout.trim().split('\n');
  run('docker', ['volume', 'rm', ...disks], { quiet: true });
  for (const path of ['.env', '.env.d']) rmSync(`${ROOT}/${path}`, { recursive: true });
}

/**
 * The machine is gone: every container, every disk, every setting and every image of ours. What is left is what the founders
 * keep and what lies at the other place. The exchange goes on as if nothing had happened, and knows orders that we have forgotten.
 */
async function lost({ note, fail, people, told }) {
  const me = Object.assign(new Person('me'), people[0]);
  await me.signIn();
  const own = ownMoney(sql);
  await own.before();
  const minute = new Date();
  minute.setUTCSeconds(0, 0);
  minute.setUTCMinutes(minute.getUTCMinutes() + 1);
  await pause(minute.getTime() - Date.now() + 1_000);
  // After the chosen minute one more person signs up, and trades. Coming back to that minute, we know neither.
  const late = await (await new Person('latecomer').signUp()).openWallet();
  const forgotten = [];
  const { asks } = (await late.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value;
  const price = (percent) => String(Math.round((Number(asks[0].price) * percent) / 100));
  for (const asked of [
    { side: 'buy', amount: '0.001', price: price(103) },
    { side: 'buy', amount: '0.001', price: price(80), waits: true },
  ]) {
    const { key, outcome } = await late.order(asked);
    forgotten.push({ key, outcome, asked, owner: late.owner, from: Date.now(), ms: 0, forgotten: true });
  }
  if (!forgotten.some((one) => one.outcome.accepted)) return fail('the last orders before the loss were not taken');
  // The bus writes down whoever wanted to say or hear more than bus.mjs gives them.
  const refusedOnBus = said('nats', 5_000).match(/^.*Violation.*$/gm) ?? [];
  if (refusedOnBus.length > 0) fail(`the message bus refused one of our own services: ${refusedOnBus.slice(0, 5).join(' | ')}`);
  else note('the message bus refused nobody of ours all day');
  const { nonces, say } = await own.after();
  console.log(`  our own money when all is lost: ${say}`);
  await pause(75_000); // a change is at the other place within a minute
  const from = Date.now();
  takeAway(OUTSIDE);
  const to = minute.toISOString().slice(0, 16).replace('T', ' ');
  if (!onHost('back', `${KEPT}/recovery-sheet.txt`, '--to', to, '--store-ca', `${KEPT}/ca.pem`).ok)
    return fail('the lost machine did not come back');
  if (!onHost('open').ok) return fail('the door of the machine that came back does not open');
  const took = Math.round((Date.now() - from) / 1000);
  const [[strangers]] = sql(`SELECT count(*) FROM identity.users WHERE email = '${late.email}'`);
  if (strangers !== '0') fail(`the machine came back to a later minute than ${to}: it knows somebody who came after it`);
  const after = await wrongs(people, told, ROUND);
  for (const words of after.wrong.slice(0, 20)) fail(`after the machine came back: ${words}`);
  const back = Object.assign(new Person('back'), people[0]);
  await back.signIn();
  const history = await back.must('GET', `/api/v1/venue/orders/history?owner=${back.owner}`);
  if (!history.orders?.length) fail('after the machine came back a person does not see their orders');
  if (!after.wrong.length)
    note(
      `the machine was lost and a new one stood ${took} s later, back at ${to} UTC: all ${after.orders} orders and every cent of them as they were then, the ledger's chain whole (${after.posts} posts), and a person signs in and sees their orders`,
    );

  // What came after that minute is still at the exchange. The person we have forgotten signs up again with the same wallet; their desk makes
  // itself a new key, as the exchange knows the old one and we don't.
  const same = Object.assign(new Person('latecomer-again'), { key: late.key, wallet: late.wallet, owner: late.owner });
  await same.signUp();
  await same.openWallet('1');
  const seen = await same.must('GET', `/api/v1/venue/orders/history?owner=${same.owner}`);
  if ((seen.orders?.length ?? 0) < 2) fail('orders from after the chosen minute are not shown, though the exchange has them');
  // Their open tab still holds an order that never got its answer, and asks again under the same name.
  const had = async () => (await onRecord(late.owner, '/order-history')).length;
  const before = await had();
  const answers = [];
  for (const { asked } of forgotten) answers.push(await same.order(asked).catch((err) => ({ lost: err.message })));
  if ((await had()) !== before)
    fail(`an order from after the chosen minute went to the exchange a second time: ${JSON.stringify(answers).slice(0, 600)}`);
  else
    note(`orders from after the chosen minute are shown as the exchange has them, and asked again under the same name none goes out twice`);

  // Our own money that moved after that minute: the exchange has it, and our books find it there.
  const found = await own.back(nonces).catch((err) => fail(err.message));
  if (found) {
    console.log(`  our own money after the comeback: ${found.say}`);
    note(
      `our own money that moved after the chosen minute is found at the exchange: fees on orders nobody here remembered, their claim, and ${found.unknown} transfers to our wallet our books had forgotten; each is booked once, none left again, and both sides agree to the last digit`,
    );
    note(found.inWallet);
  }

  // Planted: one post of the ledger is gone.
  sql(`SET session_replication_role = replica; DELETE FROM ledger.ledger_tx WHERE seq = (SELECT min(seq) + 1 FROM ledger.ledger_tx);`);
  const torn = await wrongs(people, told);
  if (torn.wrong.some((words) => words.includes('chain is broken'))) note('planted: a post lost from the ledger is caught');
  else fail('the planted lost post was not caught');
}
