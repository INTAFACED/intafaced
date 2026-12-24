// A bad day while people trade: a service dies in the middle of an order, the database dies, the machine goes off and comes
// back, a new version goes in and out, and the backup is put back on an empty machine. After each the exchange's record, our
// journal and our ledger have to say the same about every order and every cent. The exchange never stops, as in real life.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { Person, handOverAgain, onRecord } from './person.mjs';
import { ROOT, compose, exchange, healthy, pause, run, said, services, start } from './stack.mjs';

const OUTSIDE = ['outside'];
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

/** Everything that doesn't add up between what people asked, what the exchange has, our journal and our ledger. */
export async function wrongs(people, told) {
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
    for (const { key, outcome, lost } of asked) {
      const times = there.filter((id) => id === idOf(key)).length;
      if (lost) wrong.push(`${key} never got a yes or no (${lost}); the exchange has it ${times} times`);
      else if (outcome.accepted && times !== 1) wrong.push(`${key} was accepted and the exchange has it ${times} times`);
      else if (!outcome.accepted && times > 0) wrong.push(`${key} was refused (${outcome.refusal?.code}) and the exchange has it`);
      if (!lost && kept.get(key) !== `true,${outcome.accepted}`)
        wrong.push(`our journal says "${kept.get(key)}" about ${key}, the person was told ${outcome.accepted ? 'yes' : 'no'}`);
    }
    const ids = new Set(asked.map((one) => idOf(one.key)));
    for (const id of there) if (!ids.has(id)) wrong.push(`the exchange has an order ${id} that ${owner} never asked for`);
    const fills = await onRecord(owner, '/fills', { since: new Date(0).toISOString() });
    fees += sum(fills.map((one) => one.builderFee));
    for (const {
      key,
      asked: { amount },
    } of asked) {
      const filled = sum(fills.filter((one) => one.venueClientOrderId === idOf(key)).map((one) => one.amount));
      if (filled > units(amount)) wrong.push(`${key} asked for ${amount} and got ${filled} of 10^-18, so it was handed over twice`);
    }
    const [{ equity }, open] = [await onRecord(owner, '/account-summary'), await onRecord(owner, '/positions')];
    const should =
      units('10000') +
      sum(fills.map((one) => one.realisedPnl ?? '0')) -
      sum(fills.map((one) => one.venueFee)) -
      sum(fills.map((one) => one.builderFee)) +
      sum(open.map((one) => one.unrealisedPnl ?? '0'));
    if (units(equity) !== should) wrong.push(`${owner} has ${equity} at the exchange, and their trades add up to ${should} of 10^-18`);
  }
  // One process signs at a time, and its turns never go back: an older one after a newer one is two that signed side by side.
  for (const [key, turn, before] of sql(
    `SELECT * FROM (SELECT business_key, signed_turn, max(signed_turn) OVER (ORDER BY signed_at, signed_turn) AS newest
       FROM trade.user_venue_actions WHERE signature IS NOT NULL) signed WHERE signed_turn IS NULL OR signed_turn < newest`,
  ))
    wrong.push(`${key} was signed in turn ${turn || '(none)'} after turn ${before}, so two processes signed side by side`);
  // Our own fee is the one money of ours in this: every cent of it has to reach the ledger, once.
  const earned = () =>
    sum(
      sql(
        `SELECT e.amount FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id WHERE t.reason = 'trade.builder_fee.earned' AND e.direction = 'credit'`,
      ).flat(),
    );
  for (let tries = 0; tries < 45 && earned() !== fees; tries += 1) await pause(1000);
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
  return { wrong, orders: told.length, fees, posts: Number(count) };
}

const idOfOne = (name) => compose(['ps', '-q', name], { quiet: true }).stdout.trim();
const pidOf = (id) => run('docker', ['inspect', '--format', '{{.State.Pid}}', id], { quiet: true }).stdout.trim();
/** Ends the main process of these containers the hard way, as when the power goes; docker's own restart rule brings them back. */
function kill(names) {
  const ids = names.map((name) => compose(['ps', '-q', name], { quiet: true }).stdout.trim()).filter(Boolean);
  const pids = run('docker', ['inspect', '--format', '{{.State.Pid}}', ...ids], { quiet: true })
    .stdout.split('\n')
    .filter((pid) => Number(pid) > 0);
  run('sudo', ['kill', '-9', ...pids]);
}

export async function badDay({ note, fail, ca }) {
  await exchange('/test/switches', { weightBudgetPerMinute: 10_000_000 });
  const ours = services().filter((name) => !OUTSIDE.includes(name));
  const lasting = ours.filter((name) => !/migrate|streams/.test(name));
  const told = [];
  let people;
  const work = new Worker(new URL('./traders.mjs', import.meta.url), {
    workerData: { ca, people: 6, tag: randomBytes(3).toString('hex') },
  });
  const ready = new Promise((yes, no) => {
    work.on('error', (err) => (fail(`the people who trade broke off: ${err.message}`), no(err)));
    work.on('message', (one) => (one.ready ? yes(one.ready) : one.seen ? fail(one.seen) : told.push(one)));
  });
  const over = new Promise((yes) => work.on('exit', yes));
  people = await ready;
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
  await scene('the message bus and the cache die', () => kill(['nats', 'redis']));
  await scene('the whole machine goes off and comes back', () => kill(lasting));

  await scene('one of the processes that only read dies', () => run('sudo', ['pkill', '-9', '-n', '-f', 'dist/reader[s].js']));
  await scene('svc-trade freezes, a second one takes over, and the first wakes up', () =>
    twoAtOnce(fail, (first) => {
      run('docker', ['pause', first], { quiet: true });
      return () => run('docker', ['unpause', first], { quiet: true });
    }),
  );
  await scene('svc-trade loses its database, a second one takes over, and the connection comes back', () =>
    twoAtOnce(fail, (first, wall) => {
      const cut = ['OUTPUT', '-p', 'tcp', '--dport', '5432', '-m', 'cgroup', '--path', `system.slice/docker-${first}.scope`, '-j', 'DROP'];
      wall('-A', ...cut);
      return () => wall('-D', ...cut);
    }),
  );

  // A new version with a new table in the database, one that can't start, and then the old one again.
  run('docker', ['tag', 'intafaced/app:dev', 'intafaced/app:before']);
  const make = (version, ...steps) =>
    run('docker', ['build', '-q', '-t', `intafaced/app:${version}`, '-'], {
      input: ['FROM intafaced/app:before', ...steps, ''].join('\n'),
    });
  make(
    'next',
    'ENV LAUNCH_VERSION=next',
    "RUN echo 'CREATE TABLE trade.launch_rehearsal (id int);' > services/svc-trade/drizzle/29990101000000_launch_rehearsal.sql",
  );
  make('broken', 'ENV LAUNCH_VERSION=broken', 'RUN rm services/svc-campaigns/dist/index.js');
  const put = (version) => {
    run('docker', ['tag', `intafaced/app:${version}`, 'intafaced/app:dev']);
    return run('node', ['tooling/infra/new-version.mjs', '-f', 'docker-compose.apps.yml', '-f', 'tooling/launch/stand-in.yml'], {
      allow: true,
    });
  };
  await scene('a new version goes in, one service at a time', () => (put('next').ok ? null : fail('the new version did not go in')));
  await scene('a version that cannot start is turned back', () => (put('broken').ok ? fail('a version that cannot start went in') : null));
  await scene('the old version comes back, one service at a time', () =>
    put('before').ok ? null : fail('the old version did not come back'),
  );

  work.postMessage('stop');
  await over;
  const after = await wrongs(people, told);
  for (const words of after.wrong.slice(0, 20)) fail(words);
  if (!after.wrong.length)
    note(
      `all ${after.orders} orders of the day are at the exchange exactly once or were refused, our journal says the same, and our fee of ${after.fees} of 10^-18 USDC is in the ledger to the last digit (${after.posts} posts)`,
    );

  // Planted: an order lost while a service restarts, and one that nobody asked for. A check that can't see them is worth nothing.
  const gone = told.findLast((one) => one.outcome?.accepted);
  if (!gone) throw new Error('not one order was accepted all day, so there is nothing to plant');
  sql(`SET session_replication_role = replica; DELETE FROM trade.user_venue_actions WHERE business_key = '${gone.key}';`);
  const planted = await wrongs(
    people,
    told.filter((one) => one !== told.find((other) => other.outcome?.accepted)),
  );
  if (planted.wrong.some((words) => words.includes(gone.key)) && planted.wrong.some((words) => words.includes('never asked for')))
    note('planted: an order lost from our journal and an order nobody asked for are both caught');
  else fail('the planted lost order was not caught');

  // Planted: what several processes could do wrong. An order handed over twice is planted last, because the exchange can't undo it.
  const turned = (by) =>
    sql(
      `UPDATE trade.user_venue_actions SET signed_turn = signed_turn ${by} WHERE business_key = (SELECT business_key FROM trade.user_venue_actions WHERE signed_turn IS NOT NULL ORDER BY signed_at DESC LIMIT 1);`,
    );
  turned('- 1');
  if ((await wrongs(people, told)).wrong.some((words) => words.includes('two processes signed side by side')))
    note('planted: an order that a second process signed beside the first is caught');
  else fail('two processes that sign for one person were not caught');
  turned('+ 1');
  const me = Object.assign(new Person('me'), people[0]);
  await me.signIn();
  const [{ owner }, other] = [people[0], people[1]];
  const honest = await me.peek(other.owner);
  if (honest.sees.length || !honest.own) fail(`${owner} should see their own account and no other: ${JSON.stringify(honest)}`);
  const enter = (email) =>
    sql(
      `UPDATE protocol.venue_wallet_connections SET user_id = (SELECT id::text FROM identity.users WHERE email = '${email}') WHERE lower(address) = '${other.owner}';`,
    );
  enter(people[0].email);
  const { sees } = await me.peek(other.owner);
  if (sees.length === 2) note("planted: another person's wallet entered as one's own is caught, alone and in a gathered question");
  else fail(`the sight of another person's account was not caught: ${JSON.stringify(sees)}`);
  enter(other.email);

  await restore({ note, fail, people, told, gone, lasting });
}

/**
 * A second whole svc-trade comes up beside the first, waits, and takes over once the first is cut off. Then the first comes back and still
 * believes that it signs the orders. `cut` cuts it off and gives back how to undo that.
 */
async function twoAtOnce(fail, cut) {
  const SECOND = 'intafaced-svc-trade-second';
  const since = new Date().toISOString();
  const first = idOfOne('svc-trade');
  const until = async (id, words, otherwise) => {
    for (let tries = 0; tries < 60; tries += 1, await pause(500))
      if (run('docker', ['logs', '--since', since, id], { quiet: true }).text.includes(words)) return;
    fail(`with two svc-trades: ${otherwise}`);
  };
  const wall = (...rule) => run('sudo', ['nsenter', '-t', pidOf(idOfOne('outside')), '-n', 'iptables', ...rule]);
  compose(['run', '-d', '--no-deps', '--name', SECOND, '-e', 'HTTP_PORT=4204', 'svc-trade'], { quiet: true });
  await until(SECOND, 'trade.order_desk.waiting', 'the second one did not wait for its turn');
  await pause(5_000);
  if (run('docker', ['logs', SECOND], { quiet: true }).text.includes('svc-trade ready'))
    fail('a second svc-trade started beside a living one');
  const back = cut(first, wall);
  await until(SECOND, 'svc-trade ready', 'the second one did not take over from one that was cut off');
  // The address is the second one's from now on, as when a host moves a service. What hangs at the first one stays there.
  const moved = ['PREROUTING', '-t', 'nat', '-p', 'tcp', '--dport', '4004', '-j', 'REDIRECT', '--to-port', '4204'];
  wall('-A', ...moved);
  await pause(5_000);
  back();
  await until(first, 'trade.order_desk_lost', 'the first one did not notice that it had lost its turn');
  await pause(5_000);
  run('docker', ['stop', SECOND], { quiet: true });
  wall('-D', ...moved);
  run('docker', ['rm', SECOND], { quiet: true });
}

/** The nightly backup, put back on a machine that has nothing: new disks, the same settings. */
async function restore({ note, fail, people, told, gone, lasting }) {
  compose(['--profile', 'beta', 'run', '--rm', '-T', 'pg-backup', 'sh', '/backup-bin/pg-backup.sh', 'backup'], { quiet: true });
  const ours = services().filter((name) => !OUTSIDE.includes(name));
  const from = Date.now();
  compose(['rm', '-sf', ...ours], { quiet: true });
  for (const volume of ['pgdata', 'redisdata', 'natsdata', 'edgestate'])
    run('docker', ['volume', 'rm', `intafaced_${volume}`], { quiet: true });
  // The server must hold none of our databases when the backup goes in, as pg-backup.sh says: without our own first-start scripts.
  // It gets the old server's password: the backup brings its roles along and signs in with it from then on.
  const docker = (words) => run('docker', words.split(' '), { quiet: true });
  const [, password] = /^PG_BACKUP_PASSWORD='?([0-9a-f]+)/m.exec(readFileSync(`${ROOT}/.env`, 'utf8'));
  docker(
    `run -d --name launch-fresh --network intafaced_default -v intafaced_pgdata:/var/lib/postgresql/data -e POSTGRES_USER=intafaced -e POSTGRES_PASSWORD=${password} -e POSTGRES_DB=postgres postgres:16-alpine`,
  );
  run('docker', ['exec', 'launch-fresh', 'sh', '-c', 'until pg_isready -q -h 127.0.0.1 -U intafaced; do sleep 1; done'], { quiet: true });
  const backup = (words, ...more) =>
    compose([...`--profile beta run --rm -T --no-deps ${words}`.split(' '), ...more], { quiet: true, allow: true });
  const newest = backup('pg-backup sh -c', 'ls -1d /backups/2*Z | tail -1').stdout.trim();
  const put = backup(`-e PGHOST=launch-fresh pg-backup sh /backup-bin/pg-backup.sh restore ${newest}`);
  docker('stop launch-fresh');
  docker('rm launch-fresh');
  if (!put.ok) return fail(`the backup does not go back into an empty server: ${put.text.slice(-600)}`);
  const broken = await start(ours, 400);
  for (const one of broken) {
    fail(`${one.name} does not start on the restored database: ${JSON.stringify(one)}`);
    console.log(said(one.name));
  }
  compose(['exec', '-T', 'svc-edge', 'sh', '-c', 'printf %s "{\\"killed\\":[]}" > "$EDGE_KILL_STATE_PATH"'], { allow: true, quiet: true });
  compose(['restart', 'svc-edge'], { quiet: true });
  await healthy(lasting);
  const after = await wrongs(
    people,
    told.filter((one) => one !== gone),
  );
  // The order taken out of the journal above is missing in the backup too, and only that one.
  const wrong = after.wrong.filter((words) => !words.includes('never asked for'));
  for (const words of wrong.slice(0, 20)) fail(`after the backup was put back: ${words}`);
  const back = Object.assign(new Person('back'), people[0]);
  await back.signIn();
  const history = await back.must('GET', `/api/v1/venue/orders/history?owner=${back.owner}`);
  if (!history.orders?.length) fail('after the backup was put back a person does not see their orders');
  if (!wrong.length && !broken.length)
    note(
      `the backup stands on an empty machine again after ${Math.round((Date.now() - from) / 1000)} s: every order and every cent as before, and a person signs in and sees their orders`,
    );
  // Planted: one post of the ledger is gone.
  sql(`SET session_replication_role = replica; DELETE FROM ledger.ledger_tx WHERE seq = (SELECT min(seq) + 1 FROM ledger.ledger_tx);`);
  const torn = await wrongs(people, told);
  if (torn.wrong.some((words) => words.includes('chain is broken'))) note('planted: a post lost from the ledger is caught');
  else fail('the planted lost post was not caught');
  // Planted: one order of the day goes to the exchange once more, under its own name.
  await handOverAgain(
    people[0],
    told.findLast(
      (one) => one.owner === people[0].owner && one !== gone && one.outcome?.accepted && one.asked.side === 'buy' && !one.asked.waits,
    ),
  );
  const doubled = await wrongs(people, told);
  if (doubled.wrong.some((words) => words.includes('handed over twice'))) note('planted: an order that was handed over twice is caught');
  else fail('the order that was handed over twice was not caught');
}
