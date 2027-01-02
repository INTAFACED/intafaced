// Things go wrong on purpose, and somebody's phone has to ring: each alarm of tooling/alarm once, with the time it took from the moment it
// broke. Nobody answers the first one, so after ten minutes the second person is asked. At the end the whole machine goes, and the watch on
// another machine rings in its place.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from './bad-day.mjs';
import { booksStand, foundersChangeTheBooks } from './founders.mjs';
import { MARKET, Person } from './person.mjs';
import { phones } from './phone.mjs';
import { OUTSIDE as KEPT, SITE } from './settings.mjs';
import { ROOT, compose, onHost, pause, run, services } from './stack.mjs';

const OUTSIDE = ['outside', 'mail'];
const seconds = (ms) => `${(ms / 1000).toFixed(0)} s`;

/** Each has a phone that is signed in, and an old one that was signed out from elsewhere. */
export function sayYes(phone, name, user) {
  for (const [who, signIn] of [
    [name, sql(`SELECT family_id FROM identity.sessions WHERE user_id = '${user}' AND NOT revoked ORDER BY created_at DESC LIMIT 1`)[0][0]],
    [`${name}, signed out`, randomUUID()],
  ]) {
    const yes = phone(who);
    sql(
      `INSERT INTO notify.push_devices (user_id, device, address, locale, confirmed_at, sign_in)
       VALUES ('${user}', '${yes.endpoint}', '${JSON.stringify(yes)}', 'en', now(), '${signIn}')`,
    );
  }
}

/** The copy for testing stands on another machine and knows two things about this one: its address and its key. Answers how to start its watch. */
export function watchOutside() {
  const own = Object.fromEntries(
    [...readFileSync(`${ROOT}/.env`, 'utf8').matchAll(/^([A-Z_]+)=(.*)$/gm)].map((found) => [found[1], found[2]]),
  );
  const settings = {
    APP_ENV: 'test',
    SITE: 'copy.intafaced.test',
    WATCH_KEY: randomBytes(32).toString('hex'),
    WATCH_RINGS: 'off',
    WATCH_OTHER_SITE: new URL(SITE).host,
    WATCH_OTHER_KEY: own.WATCH_KEY,
    WATCH_PRACTICE_PHONE: '9443',
    WATCH_STATE: '/tmp',
    NODE_EXTRA_CA_CERTS: '/outside.pem',
  };
  const more = Object.keys(settings).flatMap((name) => ['-e', name]);
  return (...extra) =>
    execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        'launch-other-machine',
        '--network',
        'host',
        '-v',
        `${KEPT}/ca.pem:/outside.pem:ro`,
        ...more,
        ...extra,
      ].concat(['intafaced/app:dev', 'node', 'tooling/alarm/watch.mjs']),
      { env: { ...process.env, ...settings }, stdio: 'pipe' },
    );
}

/** Two alarms of the shops, at night: one wakes the founders, the other waits for the morning. Each ends on their phones too. */
async function shopAlarms({ ring, answer, heard, note, fail }) {
  process.env.ADMIN_ORIGIN = 'https://console.intafaced.test';
  const watchAt = (night) => {
    process.env.WATCH_NIGHT = night;
    compose(['up', '-d', '--no-build', '--no-deps', 'watch'], { quiet: true });
  };
  const hour = (new Date().getUTCHours() + 8) % 24;
  watchAt(`${(hour + 22) % 24}-${(hour + 3) % 24}`);
  const payment = `planted-${randomUUID()}`;
  const planted = Date.now();
  // No partner for shops is set here, so svc-bank itself ends what it would have raised, which has an empty `ref`. This one stays until we end it.
  sql(`INSERT INTO bank.shop_alarms (kind, ref, says, at_ms) VALUES
         ('silence', '${payment}', 'planted', ${planted}), ('paid_twice', '${payment}', 'Payment ${payment}', ${planted})`);
  const silent = await ring('shop-silence', planted, 180_000);
  if (!silent) return fail('the partner of the shops was silent and no phone rang');
  note(`the partner that pays shops is silent at night: a founder's phone rang after ${seconds(silent.at - planted)}, "${silent.title}"`);
  await answer(silent);
  await pause(60_000);
  if (heard.some((one) => one.alarm?.id === 'shop-paid-twice')) fail('a payment made twice woke somebody at night');
  const morning = Date.now();
  watchAt('none');
  const twice = await ring('shop-paid-twice', morning, 120_000);
  if (!twice) return fail('the night was over and no phone said that a payment was made twice');
  note(`a payment made twice waited for the morning: a founder's phone rang ${seconds(twice.at - morning)} after it, "${twice.title}"`);
  const [[row]] = sql(`SELECT id FROM bank.shop_alarms WHERE ref = '${payment}' AND kind = 'paid_twice'`);
  const tapped = await fetch(twice.alarm.answer.replace('https://copy.intafaced.test', 'http://127.0.0.1:8088'), { redirect: 'manual' });
  const opens = tapped.headers.get('location');
  if (tapped.status !== 303 || opens !== `https://console.intafaced.test/bank-ops?alarm=${row}`)
    fail(`a tap on it opens ${opens ?? `a page with status ${tapped.status}`}`);
  else note('a tap on it opens exactly this alarm in the console');
  await pause(200_000);
  const again = heard.filter((one) => one.alarm?.id === 'shop-paid-twice' && one.phone === twice.phone).length;
  if (again !== 1) fail(`one payment made twice rang ${again} times`);
  const ended = Date.now();
  sql(`UPDATE bank.shop_alarms SET ended_ms = ${ended} WHERE ended_ms IS NULL`);
  for (const began of [silent, twice]) {
    const over = await ring(began.alarm.id, ended, 180_000, (one) => one.title === `Over: ${began.title}`);
    if (over) note(`it ended, and the phone said so after ${seconds(over.at - ended)}: "${over.title}"`);
    else fail(`the phones never heard the end of "${began.title}"`);
  }
  if (heard.some((one) => `${one.title} ${one.body}`.includes(payment))) fail('a phone was told which payment it is');
  // Shops are switched off while their partner is silent: svc-bank ends that within half a minute, and no phone rings for it.
  const off = Date.now();
  sql(`INSERT INTO bank.shop_alarms (kind, ref, says, at_ms) VALUES ('silence', '', 'planted', ${off})`);
  const isOver = () => sql(`SELECT count(*) FROM bank.shop_alarms WHERE ref = '' AND ended_ms IS NOT NULL AND shops_off`)[0][0] === '1';
  while (!isOver() && Date.now() < off + 60_000) await pause(1_000);
  if (!isOver()) return fail('shops are switched off, and the silence of their partner still stands');
  note(`shops are switched off: the silence of their partner was over after ${seconds(Date.now() - off)}`);
  await pause(90_000);
  if (heard.some((one) => one.alarm?.id === 'shop-silence' && one.at > off && !one.title.startsWith('Over: ')))
    fail('a phone rang for the silent partner of shops that are switched off');
}

/** The books stopped by themselves over the line that didn't add up. It is put right, and only the two founders together start them again. */
async function booksGoOn({ founders, wrongLine, note, fail }) {
  const stopped = await booksStand(founders[0]);
  if (!stopped.frozen) return fail("the ledger doesn't add up and goes on booking");
  sql(`SET session_replication_role = replica; UPDATE ledger.ledger_entries SET amount = amount - 1 WHERE id = '${wrongLine}';`);
  const from = Date.now();
  await foundersChangeTheBooks(founders, 'unfreeze');
  const took = seconds(Date.now() - from);
  await pause(130_000); // it proves its whole book every minute, and would stop again over anything that is still wrong
  const after = await booksStand(founders[0]);
  if (after.frozen) return fail(`the books stopped again after they were put right: ${after.reason}`);
  note(
    `the books had stopped by themselves ("${stopped.reason}"); put right, two founders started them again in ${took}, one alone could not, and they went on`,
  );
  const byHand = Date.now();
  await foundersChangeTheBooks(founders, 'freeze', 'the rehearsal of a stop by hand');
  const stood = seconds(Date.now() - byHand);
  await foundersChangeTheBooks(founders, 'unfreeze');
  note(`by hand two founders stopped the books in ${stood}, and started them again`);
}

export async function alarms({ note, fail, founders }) {
  const { phone, heard, close } = await phones();
  const second = await new Person('second-person').signUp();
  // Their trade gives the ledger its first lines, our fee, so that one can be wrong later.
  await second.openWallet();
  const { asks } = (await second.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value;
  await second.order({ side: 'buy', amount: '0.001', price: String(Math.round(Number(asks[0].price) * 1.03)) });
  const lines = () => Number(sql('SELECT count(*) FROM ledger.ledger_entries')[0][0]);
  for (let tries = 0; tries < 60 && lines() === 0; tries += 1) await pause(1_000);
  if (lines() === 0) fail('a trade was made and the ledger has no line of it');
  const [[secondId]] = sql(`SELECT id FROM identity.users WHERE email = '${second.email}'`);
  for (const [name, user] of [...founders.map(({ userId }, i) => [`founder ${i + 1}`, userId]), ['the second person', secondId]]) {
    sayYes(phone, name, user);
  }
  if (!onHost('second-person', second.email).ok) return fail('the second person was not taken down');

  const otherMachine = watchOutside();
  otherMachine();
  await pause(45_000); // both watches read the list of phones every half minute
  if (heard.length) fail(`phones rang although nothing was wrong: ${heard.map((one) => one.title).join(', ')}`);

  const ring = async (id, from, patience, which = () => true) => {
    for (const until = from + patience; Date.now() < until; await pause(200)) {
      const one = heard.find((each) => each.alarm?.id === id && each.at >= from && which(each));
      if (one) return one;
    }
    return null;
  };
  /** As a tap on the notice does it: the page opens, and its one button is pressed. */
  const answer = async (one) => {
    const address = one.alarm.answer.replace('https://copy.intafaced.test', 'http://127.0.0.1:8088');
    const page = await (await fetch(address)).text();
    const taken = await (await fetch(address, { method: 'POST' })).text();
    if (!page.includes('I have it') || !taken.includes('Somebody is on it since'))
      fail(`the alarm ${one.alarm.id} can't be answered: ${taken}`);
  };
  const alarm = async (id, words, patience, from) => {
    const one = await ring(id, from, patience);
    if (!one) return fail(`${words}: no phone rang within ${seconds(patience)}`);
    note(`${words}: a founder's phone rang after ${seconds(one.at - from)}, "${one.title}"`);
    return one;
  };

  let from = Date.now();
  compose(['pause', 'outside'], { quiet: true });
  const away = await alarm('exchange-away', 'the exchange stops answering', 180_000, from);
  compose(['unpause', 'outside'], { quiet: true });
  if (away) {
    await answer(away);
    const over = await ring('exchange-away', Date.now(), 180_000, (one) => one.title.startsWith('Over: '));
    if (!over) fail('the phones never heard that the exchange is back');
  }

  await shopAlarms({ ring, answer, heard, note, fail });

  // Several things at once, each planted where the alarm looks. svc-trade stands still, so it can't put its own table right.
  const died = (from = Date.now());
  compose(['stop', 'svc-trade'], { quiet: true });
  const planted = Date.now();
  const [[wrongLine]] = sql('SELECT id FROM ledger.ledger_entries LIMIT 1');
  sql(`INSERT INTO trade.user_venue_actions (user_id, business_key, venue_id, kind, prepared, digest, signature, signed_at, created_at)
       VALUES ('${secondId}', 'launch:planted', 'planted', 'place_order', '{}', 'planted', '{}', now(), now());
       INSERT INTO trade.user_venue_entry_exits
         (id, user_id, venue_id, owner, client_key, entry_key, symbol, kind, side, trigger_price, trigger_source, region, status, unprotected, created_at, updated_at)
       VALUES (gen_random_uuid(), '${secondId}', 'planted', '0x${'0'.repeat(40)}', 'planted', 'planted', 'BTC-PERP', 'stop_loss', 'sell', 1, 'mark', 'EU',
         'waiting', 1, now(), now());
       SET session_replication_role = replica;
       UPDATE ledger.ledger_entries SET amount = amount + 1 WHERE id = '${wrongLine}';
       REVOKE SELECT ON bank.shop_alarms FROM watcher;
       REVOKE SELECT (id, kind, at_ms, ended_ms) ON bank.shop_alarms FROM watcher;`);
  run('docker', ['stop', 'launch-store'], { quiet: true });
  const rang = await Promise.all([
    alarm('app-down', 'svc-trade dies and stays away', 90_000, died),
    alarm('stop-missing', 'a stop that was asked for does not lie at the exchange', 180_000, planted),
    alarm('orders-unanswered', 'an order gets no answer', 240_000, planted),
    alarm('money-off', "one line of the ledger doesn't add up", 660_000, planted),
    alarm('backup-old', 'the storage of the backup is gone', 840_000, planted),
    alarm('cannot-look', 'the alarm loses its right to read what shops are missing', 780_000, planted),
  ]);
  // Nobody touches the first one. Whoever is asked second opens the app's own address, and answers.
  const first = rang[0];
  const asked = first && (await ring('app-down', died, 780_000, (one) => one.phone === 'the second person'));
  if (!asked) fail('nobody asked the second person');
  else {
    const again = heard.filter((one) => one.alarm?.id === 'app-down' && one.phone === 'founder 1' && one.at < asked.at - 5_000).length;
    note(
      `nobody answered: the founder's phone rang ${again} times, and ${seconds(asked.at - first.at)} after the first ring the second person's did`,
    );
    const early = heard.filter((one) => one.phone === 'the second person' && one.at < first.at + 590_000);
    if (early.length) fail(`the second person was rung too early: ${early.map((one) => one.title).join(', ')}`);
    await answer(asked);
    const since = Date.now();
    await pause(200_000);
    if (heard.some((one) => one.alarm?.id === 'app-down' && one.at > since + 6_000)) fail('it rang on after somebody had answered');
    else note('after that answer it was quiet');
  }

  await booksGoOn({ founders, wrongLine, note, fail });

  // As production stands until its owner says PUSH=on: it pushes to no phone itself, and the copy rings the phones that said yes there.
  process.env.WATCH_PUSHES = 'off';
  compose(['up', '-d', '--no-build', '--no-deps', 'watch'], { quiet: true });
  run('docker', ['rm', '-f', 'launch-other-machine'], { quiet: true });
  const state = mkdtempSync(join(tmpdir(), 'copy-'));
  const there = founders.map(({ userId }, i) => ({
    person: userId,
    second: false,
    address: JSON.stringify(phone(`founder ${i + 1} at the copy`)),
  }));
  writeFileSync(join(state, 'phones.json'), JSON.stringify(there));
  copyFileSync(`${ROOT}/.env.d/sender.json`, join(state, 'sender.json'));
  for (const name of ['', 'phones.json', 'sender.json']) chmodSync(join(state, name), name ? 0o666 : 0o777);
  from = Date.now();
  otherMachine('-v', `${state}:/state`, '-e', 'WATCH_STATE=/state', '-e', 'WATCH_SENDER_FILE=/state/sender.json');
  const dead = await alarm('app-down', 'production may not push, and a service of it is down', 90_000, from);
  // Its watch has just been made anew, and it still knows that svc-trade answered here before.
  if (dead && dead.title !== 'svc-trade is down') fail(`a dead service was called "${dead.title}"`);
  const wrongPhone = heard.find((one) => one.at > from && !one.phone.endsWith('at the copy'));
  if (wrongPhone) fail(`production pushed although it may not: ${wrongPhone.phone} heard "${wrongPhone.title}"`);

  // The machine is gone, with everything that could ring on it.
  from = Date.now();
  const ours = services().filter((name) => !OUTSIDE.includes(name));
  compose(['kill', ...ours], { quiet: true });
  const gone = await alarm('site-gone', 'the whole machine goes, and the other one notices', 120_000, from);
  if (gone) await answer(gone);
  if (heard.some((one) => one.phone.endsWith('signed out'))) fail('a phone that was signed out rang');
  else note('no phone that was signed out rang');
  for (const one of heard) if (one.broken) fail(`a push that ${one.phone} could not open: ${one.broken}`);
  console.log(heard.map((one) => `${new Date(one.at).toISOString()} ${one.phone}: ${one.title} | ${one.body}`).join('\n'));
  for (const text of [run('docker', ['logs', 'launch-other-machine'], { quiet: true, allow: true }).text]) console.log(text.slice(-4000));
  close();
}
