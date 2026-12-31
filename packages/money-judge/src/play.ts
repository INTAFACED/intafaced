import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startPostgres } from '@intafaced/feature-test-kit';
import postgres from 'postgres';
import { playDay, type Day } from './day.js';

/** Plays days and says which were wrong. `node dist/play.js --from 1 --days 20 --at-once 4`. `--service`: another built copy of the service. */
const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const { values: v } = parseArgs({
  options: {
    from: { type: 'string', default: '1' },
    days: { type: 'string', default: '4' },
    steps: { type: 'string', default: '40' },
    'at-once': { type: 'string', default: '2' },
    network: { type: 'string', default: 'any' },
    service: { type: 'string', default: join(ROOT, 'services/svc-personal-pay') },
    out: { type: 'string' },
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

const server = await startPostgres('money-judge');
const template = await server.database('template_people_pay');
const made = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
  cwd: join(ROOT, 'services/svc-personal-pay'),
  encoding: 'utf8',
  env: { ...process.env, DATABASE_URL: template },
});
if (made.status !== 0) throw new Error(`the tables could not be made:\n${made.stdout}${made.stderr}`);
const admin = postgres(Object.assign(new URL(template), { pathname: '/postgres' }).href, { max: 1, onnotice: () => undefined });
const database = async (name: string): Promise<string> => {
  await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE template_people_pay`);
  return Object.assign(new URL(template), { pathname: `/${name}` }).href;
};

const live = (line: string) => void process.stderr.write(`${(performance.now() / 1000).toFixed(1)} ${line}\n`);
if (v.out !== undefined) mkdirSync(v.out, { recursive: true });
const seeds = Array.from({ length: days }, (_, i) => from + i);
const wrong: Day[] = [];
const sum = { days: 0, deals: 0, moved: 0, calls: 0, starts: 0, ms: 0 };
const began = Date.now();
const worker = async (): Promise<void> => {
  for (let seed = seeds.shift(); seed !== undefined; seed = seeds.shift()) {
    if (v.first && wrong.length > 0) return;
    const name = `day_${seed}`;
    const day = await playDay({
      seed,
      steps,
      network,
      folder: resolve(v.service),
      database: await database(name),
      ...(v.live ? { live } : {}),
    });
    await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
    sum.days++;
    for (const key of ['deals', 'moved', 'calls', 'starts', 'ms'] as const) sum[key] += day[key];
    if (day.complaints.length > 0) wrong.push(day);
    if (day.complaints.length > 0 || v.log) {
      const text = `${day.log.join('\n')}\n\n${day.told}\n`;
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
}
process.stdout.write(
  `${sum.days} days, ${wrong.length} wrong${wrong.length > 0 ? ` (${wrong.map((d) => d.seed).join(', ')})` : ''}: ${sum.deals} payments meant, ${sum.moved} moved, ` +
    `${sum.calls} calls, ${sum.starts} starts, ${Math.round((Date.now() - began) / 1000)} s\n`,
);
process.exitCode = wrong.length > 0 ? 1 : 0;
