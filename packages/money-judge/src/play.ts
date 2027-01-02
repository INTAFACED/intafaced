import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startPostgres } from '@intafaced/feature-test-kit';
import postgres from 'postgres';
import { change, copyOf } from './changed.js';
import { DayClock, turnDatabase, turnHere } from './clock.js';
import { playDay, type Day, type NetworkEvening } from './day.js';
import { PARTS } from './parts/index.js';

/** Plays days and says which were wrong. `node dist/play.js --from 1 --days 20 --at-once 4`. */
const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const { values: v } = parseArgs({
  options: {
    from: { type: 'string', default: '1' },
    days: { type: 'string', default: '4' },
    /** Days that are built on purpose, in place of random ones: the name of one, or `all` of these parts. */
    scenes: { type: 'string' },
    steps: { type: 'string', default: '40' },
    'at-once': { type: 'string', default: '2' },
    /** After so long no new day begins, however many were asked for. */
    minutes: { type: 'string' },
    network: { type: 'string', default: 'any' },
    /** The parts that this day has, with a comma between them. */
    part: { type: 'string', default: Object.keys(PARTS).join(',') },
    /** Another built copy of a service, of the first part or of the one that `planted` names. */
    service: { type: 'string' },
    planted: { type: 'string' },
    out: { type: 'string' },
    /** So many days in a row with the same people, and not days that know nothing of each other. */
    month: { type: 'string' },
    people: { type: 'string' },
    live: { type: 'boolean', default: false },
    log: { type: 'boolean', default: false },
    /** Ends with the first wrong day: for a planted mistake, where one is enough. */
    first: { type: 'boolean', default: false },
  },
});
const network = (['any', 'calm', 'ordinary', 'rare'] as const).find((one) => one === v.network);
if (network === undefined) throw new Error(`no network is called ${v.network}`);
const [from, days, steps] = [Number(v.from), Number(v.days), Number(v.steps)];
if (![from, days, steps].every(Number.isSafeInteger) || days < 1) throw new Error('--from, --days and --steps are whole numbers');
const most = v.minutes === undefined ? Infinity : Number(v.minutes) * 60_000;
if (!(most > 0)) throw new Error('--minutes is a number above nought');

turnHere();
const server = await startPostgres('money-judge');
const copies: string[] = [];
const own = v.part.split(',').map((name, i) => {
  const kind = PARTS[name];
  if (kind === undefined) throw new Error(`no part is called ${name}: ${Object.keys(PARTS).join(', ')}`);
  const home = join(ROOT, 'services', kind.service);
  const isOther = v.service !== undefined && (v.planted === undefined ? i === 0 : v.planted === name);
  const built = isOther && v.service !== undefined ? resolve(v.service) : home;
  const folder = kind.opens === undefined ? built : copyOf(built);
  if (kind.opens !== undefined) {
    copies.push(folder);
    change(folder, kind.opens.name, kind.opens);
  }
  return {
    kind,
    home,
    folder,
    template: `template_${i}`,
  };
});
let some = '';
for (const { home, template } of own) {
  some = await server.database(template);
  const sql = postgres(some, { max: 1, onnotice: () => undefined });
  await turnDatabase(sql).finally(() => sql.end());
  const made = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: some },
  });
  if (made.status !== 0) throw new Error(`the tables could not be made:\n${made.stdout}${made.stderr}`);
}
const at = (name: string) => Object.assign(new URL(some), { pathname: `/${name}` }).href;
const admin = postgres(at('postgres'), { max: 1, onnotice: () => undefined });

/** What the service itself had written down about each payment: after a red day that says sooner than anything else why one never left. */
const BOOKS = ['payments', 'promises', 'sends', 'refunds', 'elsewhere', 'payers'];
const written = async (database: string): Promise<string[]> => {
  const sql = postgres(database, { max: 1, onnotice: () => undefined });
  try {
    const tables = await sql<{ of: string; name: string }[]>`
      SELECT table_schema AS of, table_name AS name FROM information_schema.tables WHERE table_name IN ${sql(BOOKS)}`;
    const all = await Promise.all(
      tables.map(async ({ of, name }) => {
        const rows = await sql<{ row: Record<string, unknown> }[]>`SELECT to_jsonb(p) AS row FROM ${sql(of)}.${sql(name)} p`;
        return rows.map(({ row }) => {
          const some = Object.entries(row).filter(([, one]) => one !== null && !(typeof one === 'string' && one.length > 70));
          return `written in ${of}.${name}: ${some.map(([key, one]) => `${key}=${typeof one === 'object' ? JSON.stringify(one) : String(one)}`).join(' ')}`;
        });
      }),
    );
    return all.flat();
  } finally {
    await sql.end();
  }
};
const live = (line: string) => void process.stderr.write(`${(performance.now() / 1000).toFixed(1)} ${line}\n`);
if (v.out !== undefined) mkdirSync(v.out, { recursive: true });
const known = own.flatMap(({ kind }) => kind.scenes ?? []);
const scenes = v.scenes === undefined ? [] : v.scenes === 'all' ? known : [v.scenes];
if (v.scenes !== undefined && (scenes.length === 0 || scenes.some((one) => !known.includes(one))))
  throw new Error(`no scene is called ${v.scenes}: ${known.join(', ') || 'these parts have none'}`);
const seeds = Array.from({ length: v.scenes === undefined ? days : scenes.length }, (_, i) => from + i);
const wrong: Day[] = [];
const sum = { days: 0, deals: 0, moved: 0, calls: 0, starts: 0, ms: 0 };
const went = new Map<string, [meant: number, paid: number]>();
const began = Date.now();
/** One line for each evening. It says that something was wrong and never what: everybody can read where this is printed. */
const evening = (seed: number) => (one: NetworkEvening) => {
  const books = one.wrong === 0 ? 'the books agree' : `${one.wrong} WRONG`;
  process.stdout.write(
    `seed ${seed}, day ${one.day} (${one.date}): ${one.payments} payments so far, ${one.starts} starts, ${books}, ${Math.round(one.ms / 1000)} s\n`,
  );
  if (v.out !== undefined) appendFileSync(join(v.out, `month-${seed}.jsonl`), `${JSON.stringify(one)}\n`);
};
const worker = async (): Promise<void> => {
  for (let seed = seeds.shift(); seed !== undefined; seed = seeds.shift()) {
    if ((v.first && wrong.length > 0) || performance.now() > most) return;
    const parts = own.map(({ kind, folder, template }, i) => ({ kind, folder, template, name: `day_${seed}_${i}` }));
    const clock = new DayClock();
    for (const { name, template } of parts) {
      await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE ${template}`);
      await admin.unsafe(`ALTER DATABASE ${name} SET judge.clock = '${clock.file}'`);
    }
    const day = await playDay({
      seed,
      steps,
      scene: scenes[seed - from],
      clock,
      network,
      parts: parts.map(({ kind, folder, name }) => ({ kind, folder, database: at(name) })),
      ...(v.live ? { live } : {}),
      ...(v.people === undefined ? {} : { people: Number(v.people) }),
      ...(v.month === undefined ? {} : { nights: Number(v.month), evening: evening(seed) }),
    });
    clock.end();
    const kept = day.complaints.length === 0 ? [] : await Promise.all(parts.map(({ name }) => written(at(name))));
    for (const { name } of parts) await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
    sum.days++;
    for (const key of ['deals', 'moved', 'calls', 'starts', 'ms'] as const) sum[key] += day[key];
    for (const [part, [meant, paid]] of Object.entries(day.went)) {
      const of = went.get(part) ?? [0, 0];
      went.set(part, [of[0] + meant, of[1] + paid]);
    }
    if (day.complaints.length > 0) wrong.push(day);
    if (day.complaints.length > 0 || v.log) {
      const text = [...day.log, '', day.told, ...kept.flat(), ''].join('\n');
      if (v.out !== undefined) writeFileSync(join(v.out, `day-${seed}.txt`), text);
      else process.stdout.write(text);
      for (const c of day.complaints) process.stdout.write(`day ${seed}, step ${c.step}, ${c.rule}: ${c.text}\n`);
    }
    if (v.out !== undefined) appendFileSync(join(v.out, 'days.jsonl'), `${JSON.stringify({ ...day, log: undefined, told: undefined })}\n`);
  }
};
try {
  await Promise.all(Array.from({ length: Number(v['at-once']) }, worker));
} finally {
  await admin.end();
  await server.stop();
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
}
process.stdout.write(
  `${sum.days} days, ${wrong.length} wrong${wrong.length > 0 ? ` (${wrong.map((d) => d.seed).join(', ')})` : ''}: ${sum.deals} payments meant, ${sum.moved} moved, ` +
    `${sum.calls} calls, ${sum.starts} starts, ${Math.round((Date.now() - began) / 1000)} s\n`,
);
// Where nothing goes, nothing can go wrong: a stand-in that no longer answers what a service asks looks like many good days.
// Whoever signs for months ahead counts once for each of them, and in a month on a street most of those are stopped or missed before their day.
const few = v.month === undefined ? 8 : 20;
const still = [...went].filter(([, [meant, paid]]) => (meant >= 100 && paid * few < meant) || (sum.days >= 30 && paid === 0));
for (const [part, [meant, paid]] of still)
  process.stdout.write(`This says nothing about ${part}: of ${meant} payments only ${paid} went.\n`);
process.exitCode = wrong.length > 0 || still.length > 0 ? 1 : 0;
