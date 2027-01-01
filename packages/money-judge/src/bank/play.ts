import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { freePort, startPostgres, until } from '@intafaced/feature-test-kit';
import postgres from 'postgres';
import { playBankDay, type BankDay } from './day.js';
import { playMonth, type Evening } from './month.js';
import { SCENES } from './scenes.js';
import { isBuilt } from './town.js';

/** Plays days at the bank and says which were wrong. `node dist/bank/play.js --root <checkout> --program <its svc-bank> --from 1 --days 20`. */
const { values: v } = parseArgs({
  options: {
    root: { type: 'string', default: '../..' },
    program: { type: 'string' },
    from: { type: 'string', default: '1' },
    days: { type: 'string', default: '4' },
    steps: { type: 'string', default: '40' },
    'at-once': { type: 'string', default: '2' },
    nats: { type: 'string', default: 'nats-server' },
    /** svc-money, built: then everybody has a wallet too, and one day counts for all that leaves them. Only for a bank that asks it. */
    money: { type: 'string' },
    out: { type: 'string' },
    live: { type: 'boolean', default: false },
    first: { type: 'boolean', default: false },
    /** `all`, or one by its name: known faults instead of random days. */
    scenes: { type: 'string' },
    /** svc-personal-pay, built, for a town: then its people can pay shops straight from their own wallets. */
    pay: { type: 'string' },
    /** In the morning of this day of a month half of the people bring their dollars home to their own wallet. */
    home: { type: 'string' },
    /** So many days in a row in one town, with so many people and shops, instead of days that know nothing of each other. */
    month: { type: 'string' },
    people: { type: 'string', default: '50' },
    shops: { type: 'string', default: '3' },
    /** So many people of a town act at the same moment. */
    busy: { type: 'string', default: '10' },
  },
});
const root = resolve(v.root);
const program = resolve(v.program ?? join(root, 'target/debug/svc-bank'));
if (!isBuilt(root, program)) throw new Error(`no built bank at ${program}, or no test issuer in ${root}`);
const [from, days, steps] = [Number(v.from), Number(v.days), Number(v.steps)];
if (![from, days, steps].every(Number.isSafeInteger) || days < 1) throw new Error('--from, --days and --steps are whole numbers');

const clock = process.env.FAKETIME_TIMESTAMP_FILE;
if (v.month !== undefined && clock === undefined) throw new Error('a month needs a clock that can be turned: see README');
/** One line for each evening. It says that something was wrong and never what: everybody can read where this is printed. */
const evening = (seed: number) => (one: Evening) => {
  const payments = Object.values(one.payments).reduce((sum, n) => sum + n, 0);
  process.stdout.write(
    `seed ${seed}, day ${one.day} (${one.date}, ${one.weather}): ${payments} payments so far, ${one.faults} faults, ${one.starts} starts, ` +
      `${one.wrong === 0 ? 'the books agree' : `${one.wrong} WRONG`}, ${Math.round(one.ms / 1000)} s\n`,
  );
  if (v.out !== undefined) appendFileSync(join(v.out, `month-${seed}.jsonl`), `${JSON.stringify(one)}\n`);
};
const server = await startPostgres('money-judge-bank');
const template = await server.database('template_bank');
const at = (name: string) => Object.assign(new URL(template), { pathname: `/${name}` }).href;
const first = postgres(template, { max: 1, onnotice: () => undefined });
await first.unsafe('CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS citext; CREATE SCHEMA IF NOT EXISTS bank;');
await first.end();
const made = spawnSync(program, ['migrate'], {
  cwd: root,
  encoding: 'utf8',
  env: {
    PATH: process.env.PATH,
    APP_ENV: 'test',
    NODE_ENV: 'test',
    SERVICE_NAME: 'svc-bank',
    DATABASE_SSL: 'false',
    DATABASE_URL: template,
  },
});
if (made.status !== 0) throw new Error(`the tables could not be made:\n${made.stdout}${made.stderr}`);
const folderOf = (given: string | undefined): string | null => (given === undefined ? null : resolve(given));
const [moneyFolder, payFolder] = [folderOf(v.money), folderOf(v.pay)];
if (payFolder !== null && moneyFolder === null) throw new Error('--pay needs --money: every payment out of a wallet asks there first');
if (v.home !== undefined && payFolder === null) throw new Error('--home needs --pay: that is where people live from then on');
for (const [folder, name] of [
  [moneyFolder, 'template_money'],
  [payFolder, 'template_pay'],
] as const) {
  if (folder === null) continue;
  const tables = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: await server.database(name) },
  });
  if (tables.status !== 0) throw new Error(`the tables of ${folder} could not be made:\n${tables.stdout}${tables.stderr}`);
}
/** Of one day alone: two days on one server would write into each other's streams. */
async function mail(): Promise<{ readonly url: string; end(): void }> {
  const store = mkdtempSync(join(tmpdir(), 'money-judge-nats-'));
  const port = await freePort();
  const nats = spawn(v.nats, ['-js', '-a', '127.0.0.1', '-p', String(port), '-sd', store], { stdio: 'ignore' });
  const answers = (): Promise<boolean> =>
    new Promise((done) => {
      const socket = connect(port, '127.0.0.1', () => (socket.destroy(), done(true)));
      socket.once('error', () => done(false));
    });
  await until('nats to listen', answers, { good: Boolean, seconds: 10, everyMs: 50 });
  return { url: `nats://127.0.0.1:${port}`, end: () => (nats.kill('SIGKILL'), rmSync(store, { recursive: true, force: true })) };
}
const admin = postgres(at('postgres'), { max: 1, onnotice: () => undefined });
if (v.out !== undefined) mkdirSync(v.out, { recursive: true });
const scenes =
  v.scenes === undefined ? [] : v.scenes === 'all' ? Object.keys(SCENES).filter((name) => name !== 'a year of rent') : [v.scenes];
const seeds = Array.from({ length: v.scenes === undefined ? days : scenes.length }, (_, i) => from + i);
const wrong: BankDay[] = [];
const sum = { days: 0, purchases: 0, calls: 0, starts: 0, looks: 0 };
const began = Date.now();
const worker = async (): Promise<void> => {
  for (let seed = seeds.shift(); seed !== undefined; seed = seeds.shift()) {
    if (v.first && wrong.length > 0) return;
    const name = `bank_day_${seed}`;
    await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE template_bank`);
    const [its, pays] = [`money_day_${seed}`, `pay_day_${seed}`];
    if (moneyFolder !== null) await admin.unsafe(`CREATE DATABASE ${its} TEMPLATE template_money`);
    if (payFolder !== null) await admin.unsafe(`CREATE DATABASE ${pays} TEMPLATE template_pay`);
    const pay = payFolder === null ? undefined : { folder: payFolder, database: at(pays) };
    const post = await mail();
    const scene = scenes[seed - from];
    const options = {
      seed,
      steps,
      root,
      program,
      database: at(name),
      nats: post.url,
      ...(moneyFolder === null ? {} : { money: { folder: moneyFolder, database: at(its), pay } }),
      ...(scene === undefined ? {} : { scene }),
      ...(v.live ? { live: (line: string) => void process.stderr.write(`${line}\n`) } : {}),
    };
    const day =
      v.month === undefined || clock === undefined
        ? await playBankDay(options)
        : await playMonth({
            ...options,
            clock,
            people: Number(v.people),
            shops: Number(v.shops),
            days: Number(v.month),
            busy: Number(v.busy),
            home: v.home === undefined ? undefined : Number(v.home),
            evening: evening(seed),
          });
    post.end();
    await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
    if (moneyFolder !== null) await admin.unsafe(`DROP DATABASE ${its} WITH (FORCE)`);
    if (payFolder !== null) await admin.unsafe(`DROP DATABASE ${pays} WITH (FORCE)`);
    sum.days++;
    for (const key of ['purchases', 'calls', 'starts', 'looks'] as const) sum[key] += day[key];
    if (day.wrongs.length > 0) wrong.push(day);
    if (scene !== undefined) process.stdout.write(`${scene}: ${day.wrongs.length === 0 ? 'right' : `${day.wrongs.length} wrong`}\n`);
    for (const one of day.wrongs)
      process.stdout.write(
        v.month === undefined ? `day ${seed}, step ${one.step}, ${one.rule}: ${one.text}\n` : `seed ${seed}, day ${one.step}: wrong\n`,
      );
    if (v.out === undefined) continue;
    if (day.wrongs.length > 0 || scene !== undefined || v.month !== undefined)
      writeFileSync(join(v.out, `day-${seed}.txt`), `${day.log.join('\n')}\n\n${day.told}\n`);
    appendFileSync(join(v.out, 'days.jsonl'), `${JSON.stringify({ ...day, log: undefined, told: undefined })}\n`);
  }
};
try {
  await Promise.all(Array.from({ length: Number(v['at-once']) }, worker));
} finally {
  await admin.end();
  await server.stop();
}
process.stdout.write(
  `${sum.days} days, ${wrong.length} wrong${wrong.length > 0 ? ` (${wrong.map((d) => d.seed).join(', ')})` : ''}: ${sum.purchases} purchases, ` +
    `${sum.calls} calls, ${sum.starts} starts, ${sum.looks} looks, ${Math.round((Date.now() - began) / 1000)} s\n`,
);
process.exitCode = wrong.length > 0 ? 1 : 0;
