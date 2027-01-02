// How many people one address at the exchange carries: the exchange counts what it is asked as Hyperliquid's page says it does ("REST requests share
// an aggregated weight limit of 1200 per minute"), a growing crowd keeps its desks open, and twenty of them trade all the time. Then the same with
// services that die, an exchange that is slow, and one that refuses everybody for five minutes.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { kill } from './bad-day.mjs';
import { loadProfile } from '../scripts/owner-settings.mjs';
import { exchange, pause } from './stack.mjs';
import { stranger } from './stranger.mjs';

const TRADERS = 20;
/** Each of them goes in, moves the stop, takes an order back and goes out again in this time: five presses, seven signed requests. */
const ROUND_MS = Number(process.env.ROUND_SECONDS || '120') * 1_000;
const PEOPLE = (process.env.PEOPLE || '10,50,100,300').split(',').map(Number);
/** With so many the exchange is also slow, silent and restarted. */
const HELD = 100;
/** Somebody new comes this often: a hundred in twenty minutes. Whoever comes has everything read for the first time. */
const COMES_EVERY_MS = Number(process.env.COMES_EVERY_SECONDS || '12') * 1_000;
const SETTLE_MS = 60_000;
/** Until everybody who came has seen all of their money once, or this long. */
const ALL_THERE_MS = 900_000;
const LOOK_MS = 180_000;
const REFUSES_MS = 300_000;
/** Money. A list of waiting orders carries the time it was read, which the page shows, and is told beside it. */
const OLDEST_MS = 10_000;
const DOOR = 'http://127.0.0.1:7562';
/** One thread carries so many people without being slow itself. */
const A_GROUP = 50;

const ask = async (path, body = {}) => {
  const res = await fetch(`${DOOR}${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;

/** A program and the file it runs. Whatever else stands on its line could be a secret, and this log is public. */
const nameOf = (args) =>
  [args.split(/[ :]/)[0], ...args.split(' ').filter((word) => /^[\w@./-]+\.[cm]?[jt]s$/.test(word))].slice(0, 2).join(' ');

/** Everything stands on one small machine here, and a press that waits for its turn there says nothing about the exchange. So: how busy is it, and with what? */
function work() {
  const now = () => {
    const ps = execFileSync('ps', ['-eo', 'pid=,cputimes=,args='], { encoding: 'utf8' });
    const rows = [...ps.matchAll(/^ *(\d+) +(\d+) (.*)$/gm)].map(([, pid, spent, args]) => [pid, { spent: Number(spent), args }]);
    return {
      cores: cpus().map(({ times }) => [times.idle, Object.values(times).reduce((n, one) => n + one, 0)]),
      each: new Map(rows),
      at: Date.now(),
    };
  };
  const sum = (cores, i) => cores.reduce((n, core) => n + core[i], 0);
  const before = now();
  return () => {
    const after = now();
    const idle = (sum(after.cores, 0) - sum(before.cores, 0)) / (sum(after.cores, 1) - sum(before.cores, 1));
    const lasted = (after.at - before.at) / 1_000;
    const spent = new Map();
    for (const [pid, one] of after.each) {
      const name = nameOf(one.args);
      spent.set(name, (spent.get(name) ?? 0) + ((one.spent - (before.each.get(pid)?.spent ?? 0)) * 100) / lasted);
    }
    const most = [...spent].sort(([, a], [, b]) => b - a).slice(0, 12);
    // What began and ended in between, and what the kernel did by itself.
    const rest = (1 - idle) * 100 * after.cores.length - [...spent.values()].reduce((n, share) => n + share, 0);
    return `${after.cores.length} cores ${((1 - idle) * 100).toFixed(0)}% busy; of one core ${most.map(([name, share]) => `${share.toFixed(0)}% ${name}`).join(' | ')} | ${rest.toFixed(0)}% the rest`;
  };
}

/** Which containers died or came back, and why, and how much memory is left. */
function fallen() {
  const run = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 });
  const clean = (line) => line.replace(/[A-Za-z0-9+/_=-]{24,}/g, '…').slice(0, 260);
  try {
    const ids = run('ps', '-aq').trim().split('\n');
    const all = JSON.parse(run('inspect', ...ids));
    const odd = all.filter(({ State, RestartCount }) => RestartCount > 0 || State.OOMKilled || (!State.Running && State.ExitCode !== 0) || State.Health?.Status === 'unhealthy');
    const free = execFileSync('free', ['-m'], { encoding: 'utf8' }).split('\n')[1];
    const lines = [`memory: ${free}`];
    for (const { Name, State, RestartCount, Id, HostConfig } of odd) {
      lines.push(`${Name} ${State.Status} ${State.Health?.Status ?? ''} exit ${State.ExitCode} oom ${State.OOMKilled} restarts ${RestartCount} limit ${HostConfig.Memory} finished ${State.FinishedAt} ${State.Error}`);
      const said = execFileSync('sh', ['-c', `docker logs --tail 4000 ${Id} 2>&1 | grep -iE "fatal|heap|out of memory|panic|uncaught|unhandled|EMFILE|too many open|SIGTERM|killed" | tail -6`], { encoding: 'utf8' });
      for (const line of said.split('\n').filter(Boolean)) lines.push(`    ${clean(line)}`);
    }
    try {
      for (const line of execFileSync('sh', ['-c', 'sudo dmesg -T | grep -iE "out of memory|oom|killed process" | tail -8'], { encoding: 'utf8' }).split('\n').filter(Boolean)) lines.push(`  kernel: ${clean(line)}`);
    } catch { /* nothing there */ }
    return lines.map((line) => `  fallen: ${line}`).join('\n');
  } catch (error) {
    return `  fallen: could not look: ${String(error.message).slice(0, 200)}`;
  }
}

/** What was asked, each part by itself and how often in a minute, whether it came alone or with others. */
function partsOf(calls) {
  const often = new Map();
  for (const path of calls.flatMap(unpacked)) often.set(path, (often.get(path) ?? 0) + 1);
  return [...often].map(([path, times]) => ({ path, everyMs: Math.max(2_000, Math.round(60_000 / times)) }));
}
const unpacked = (path) => (path.startsWith('/api/v1/together') ? new URL(path, 'http://x').searchParams.getAll('ask') : [path]);

export async function limits({ note, fail, ca, report }) {
  // Whoever gets a part of each order's fee has to have a hundred dollars there, or the exchange takes no such order.
  const builder = loadProfile().values.TRADE_USER_VENUE_BUILDER_ADDRESS.value.toLowerCase();
  await ask('/test/deposit', { account: { owner: builder }, amount: '1000' });
  const cameAt = Date.now();
  await ask('/test/spent');
  const { desk, page, browser, pictures } = await stranger({ note, fail, stay: 'open' });
  const { most: mostAlone, turnedAway: awayAlone, ...alone } = await ask('/test/spent');
  const parts = Object.entries(alone).sort(([, a], [, b]) => b.weight - a.weight);
  note(
    `one person who signs up, connects and buys with a stop made the exchange count at most ${mostAlone} in a minute, ${parts.reduce((n, [, { weight }]) => n + weight, 0)} in ${seconds(Date.now() - cameAt)}; ${awayAlone} connections or subscriptions were turned away`,
  );
  console.log(
    `  ${parts.map(([what, { asked, weight, refused }]) => `${what} ${asked}× ${weight}${refused ? ` (${refused} refused)` : ''}`).join(', ')}`,
  );
  if (!desk?.calls) return fail('nobody got to the desk, so there is no minute to repeat');
  const { venue } = await exchange('/venue');
  const plan = {
    owner: desk.owner,
    streams: desk.streams,
    sockets: desk.sockets,
    parts: partsOf(desk.calls.map(({ path }) => path)),
    afterPress: [...new Set(desk.afterPress.flatMap(unpacked))],
    atHome: [...new Set(desk.atHome.flatMap(unpacked))],
  };
  const short = (path) => path.replaceAll(desk.owner, '…').slice(0, 110);
  console.log(`a desk asks:\n${plan.parts.map(({ path, everyMs }) => `  every ${everyMs / 1000} s ${short(path)}`).join('\n')}`);
  console.log(`after a press:\n${plan.afterPress.map((path) => `  ${short(path)}`).join('\n')}`);
  console.log(`at Home:\n${plan.atHome.map((path) => `  ${short(path)}`).join('\n')}`);

  const crowds = [];
  const presses = [];
  const reports = [];
  const out = [];
  const waits = [];
  let stopped = 0;
  const news = [];
  const come = (people, traders) =>
    new Promise((yes, no) => {
      const workerData = {
        ca,
        desk: plan,
        people,
        traders,
        roundMs: ROUND_MS,
        comesEveryMs: COMES_EVERY_MS,
        tag: randomBytes(3).toString('hex'),
        venueId: venue.id,
        door: DOOR,
      };
      const crowd = new Worker(new URL('./limits-crowd.mjs', import.meta.url), { workerData });
      crowds.push(crowd);
      crowd.on('error', no);
      crowd.on('message', (one) => {
        if (one.here) yes();
        else if (one.pressed) presses.push(one);
        else if (one.report) reports.push(one.report);
        else if (one.stopped) stopped += 1;
        else if (one.isNew !== undefined) news.push(one.isNew);
        else if (one.stayedOut) out.push(one.stayedOut);
        else if (one.gotIn) waits.push(one.gotIn);
      });
    });
  const everybody = (what) => crowds.forEach((crowd) => crowd.postMessage(what));
  const table = (report.table = []);

  /** Looks for so long, and says what people met. `during` is what happens to the platform or the exchange meanwhile. */
  async function look(name, ms, during = async () => {}) {
    everybody('afresh');
    await ask('/test/spent');
    const worked = work();
    const from = Date.now();
    const meanwhile = during(from);
    await pause(ms);
    await meanwhile;
    const lasted = Date.now() - from;
    reports.length = 0;
    everybody('report');
    while (reports.length < crowds.length) await pause(100);
    const { most, turnedAway, ...spent } = await ask('/test/spent');
    const mine = presses.filter((one) => one.from >= from && one.from + one.ms <= Date.now());
    const ways = Object.fromEntries(
      ['order', 'stop', 'cancel', 'close'].map((what) => {
        const all = mine.filter((one) => one.pressed === what);
        const took = all.map(({ ms: one }) => one).sort((a, b) => a - b);
        const late = all.filter((one) => one.ms > 1_000).length;
        return [
          what,
          {
            all: all.length,
            no: all.filter((one) => !one.ok || one.noes.length > 0).length,
            late,
            half: at(took, 0.5),
            most: at(took, 0.95),
            worst: took.at(-1) ?? 0,
          },
        ];
      }),
    );
    const everyone = reports.flatMap(({ people }) => people);
    const oldest = (figure) => Math.max(...everyone.map(({ worst }) => worst[figure] ?? 0));
    const row = {
      name,
      people: everyone.length,
      ways,
      oldest: Object.fromEntries(['balance', 'account', 'trades', 'orders'].map((figure) => [figure, oldest(figure)])),
      empty: Math.max(...everyone.map(({ empty }) => empty)),
      old: everyone.reduce((n, one) => n + one.old, 0) / everyone.reduce((n, one) => n + one.looks, 0),
      most,
      refusedByLimit: Object.values(spent).reduce((n, { refused }) => n + refused, 0),
      turnedAway,
      aMinute: Object.fromEntries(
        Object.entries(spent)
          .map(([what, { asked, weight }]) => [
            what,
            { asked: Math.round((asked * 60_000) / lasted), weight: Math.round((weight * 60_000) / lasted) },
          ])
          .sort((a, b) => b[1].weight - a[1].weight),
      ),
    };
    table.push(row);
    const way = (what) => `${ways[what].all} ${what}s, ${ways[what].no} refused, ${ways[what].late} over a second`;
    note(
      `${name}: ${['close', 'cancel', 'stop', 'order'].map(way).join('; ')}. Orders: half under ${ways.order.half} ms, 19 of 20 under ${ways.order.most} ms, the slowest ${ways.order.worst} ms. The oldest balance shown was ${seconds(row.oldest.balance)}, the account ${seconds(row.oldest.account)}, trades ${seconds(row.oldest.trades)}, orders ${seconds(row.oldest.orders)}; ${(row.old * 100).toFixed(0)}% of the time something was older than ten seconds${row.empty > 0 ? `; somebody new had all of it only after ${seconds(row.empty)}` : ''}. The exchange counted at most ${most} in a minute and turned away ${row.refusedByLimit} requests`,
    );
    console.log(
      `  a minute: ${Object.entries(row.aMinute)
        .map(([what, { asked, weight }]) => `${what} ${asked}× ${weight}`)
        .join(', ')}`,
    );
    console.log(`  this machine: ${worked()}`);
    console.log(fallen());
    for (const { ms: age, heard, who, hereMs } of reports
      .flatMap(({ oldest }) => oldest)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 3))
      console.log(`  the oldest money: ${seconds(age)}, somebody who ${who}, here for ${seconds(hereMs)}: ${heard.join(' | ')}`);
    const noes = new Map();
    for (const words of mine.flatMap((one) => [...one.noes, ...(one.why ? [one.why] : [])].map((why) => `${one.pressed}: ${why}`)))
      noes.set(words, (noes.get(words) ?? 0) + 1);
    const silent = new Map();
    for (const { refusals } of reports) for (const [words, n] of Object.entries(refusals)) silent.set(words, (silent.get(words) ?? 0) + n);
    for (const some of [noes, silent])
      for (const [words, n] of [...some].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${n}× ${words}`);
    return row;
  }
  /** What the page of the one real browser says at this moment. */
  const seen = async (name) => {
    await page.screenshot({ path: `${pictures}/limits-${name}.png` }).catch(() => {});
    const words = await page
      .locator('body')
      .innerText()
      .catch(() => '');
    const old = words
      .split('\n')
      .filter((line) => /as of|last read|\bold\b|ago|can.t be read|isn.t answering|away|silent|checking/i.test(line));
    console.log(`  a real page then says: ${[...new Set(old)].slice(0, 12).join(' | ') || 'nothing about its age'}`);
    return old.length > 0;
  };

  let before = 0;
  for (const people of PEOPLE) {
    await look(`while ${people - before} more come, one every ${COMES_EVERY_MS / 1_000} seconds`, 0, async () => {
      for (let more = people - before; more > 0; more -= A_GROUP) {
        const traders = Math.min(Math.max(0, TRADERS - before), more, A_GROUP);
        const group = Math.min(more, A_GROUP);
        await come(group, traders);
        before += group;
      }
    });
    const wait = waits.splice(0).sort((a, b) => a - b);
    note(
      `${people} people are in; the newest connected a wallet and opened their desk in ${seconds(at(wait, 0.5))}, the slowest in ${seconds(wait.at(-1) ?? 0)}`,
    );
    const from = Date.now();
    let isNew = 1;
    while (isNew > 0 && Date.now() - from < ALL_THERE_MS) {
      await pause(5_000);
      news.length = 0;
      everybody('new');
      while (news.length < crowds.length) await pause(50);
      isNew = news.reduce((n, one) => n + one, 0);
    }
    note(
      isNew === 0
        ? `everybody had seen all of their money ${seconds(Date.now() - from)} after the last one came`
        : `${isNew} of ${people} had not seen all of their money ${seconds(Date.now() - from)} after the last one came`,
    );
    await pause(SETTLE_MS);
    const row = await look(`${people} people`, LOOK_MS);
    if (people !== HELD) continue;
    for (const what of ['close', 'cancel', 'stop'])
      if (row.ways[what].no > 0) fail(`${row.ways[what].no} ${what}s were refused with ${people} people`);
    if (row.ways.order.most > 1_000) fail(`19 of 20 orders took up to ${row.ways.order.most} ms with ${people} people`);
    for (const figure of ['balance', 'account', 'trades'])
      if (row.oldest[figure] > OLDEST_MS)
        fail(`with ${people} people the oldest ${figure} shown was of ${seconds(row.oldest[figure])} ago`);

    await look(`${people} people, and trading and its line to the exchange die`, LOOK_MS, async () => {
      await pause(30_000);
      kill(['svc-trade']);
      await pause(60_000);
      await ask('/test/connector-dies');
    });
    await ask('/test/exchange', { is: 'slow' });
    await look(`${people} people at a slow exchange`, LOOK_MS);
    let says = false;
    await ask('/test/exchange', { is: 'refuses' });
    await look(`${people} people at an exchange that refuses everybody for five minutes`, REFUSES_MS, async () => {
      await pause(120_000);
      says = await seen('refused');
    });
    if (!says) fail('a page whose exchange refuses for two minutes says nothing about the age of its figures');
    await ask('/test/exchange', { is: 'well' });
    await look(`${people} people in the minute after it`, 60_000);
  }

  // Everything at the exchange was asked for once, and everything that was confirmed is there.
  everybody('stop');
  for (const until = Date.now() + 180_000; stopped < crowds.length && Date.now() < until;) await pause(500);
  if (stopped < crowds.length) fail('a press got no answer in three minutes');
  await pause(5_000);
  let twice = 0;
  let missing = 0;
  let nobodys = 0;
  for (const [owner, all] of Map.groupBy(presses, (one) => one.owner)) {
    const there = Map.groupBy(
      (await ask('/test/orders', { owner })).filter(({ cloid }) => cloid),
      ({ cloid }) => cloid,
    );
    const asked = new Set(all.flatMap(({ orders }) => orders));
    for (const [cloid, same] of there) {
      if (same.length > 1) twice += 1;
      if (asked.has(cloid)) continue;
      nobodys += 1;
      console.log(`  nobody asked for: ${JSON.stringify(same).slice(0, 400)}`);
    }
    for (const { ok, orders } of all) if (ok) missing += orders.filter((cloid) => !there.has(cloid)).length;
  }
  note(
    `${presses.length} presses: ${twice} orders went out twice, ${missing} that were confirmed are not at the exchange, ${nobodys} nobody asked for`,
  );
  if (twice + missing + nobodys > 0) fail('what people pressed and what the exchange holds are not the same');
  for (const words of new Set(out)) console.log(`  stayed out: ${words}`);
  if (out.length > 0) note(`${out.length} people never got in`);
  for (const crowd of crowds) await crowd.terminate();
  await browser.close();
}
