import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** A mistake that somebody could make, as a change to a built service. The judge has to catch it before a green day of it says anything. */
interface Plant {
  readonly name: string;
  readonly file: string;
  readonly from: string;
  readonly by: string;
}

const PEOPLE_PAY: readonly Plant[] = [
  {
    name: 'promises are counted without a lock',
    file: 'purse.js',
    from: 'SELECT pg_advisory_xact_lock(hashtextextended(${`personal-pay:${id}`}, 0))',
    by: 'SELECT ${id}::text',
  },
  {
    name: 'a new number each time its words are asked',
    file: 'payments.js',
    from: 'await lookedAt(app, [row], saw);',
    by: 'await lookedAt(app, [row], saw); row.nonce = nonceOf(String(Math.random())); await app.sql `UPDATE payments SET nonce = ${row.nonce} WHERE id = ${row.id} AND signature IS NULL`;',
  },
  { name: 'arrived before a block has it', file: 'views.js', from: ": 'sending'", by: ": 'arrived'" },
  { name: 'paid for good while the network can still take it back', file: 'watch.js', from: '&& trace.block <= head.finalBlock', by: '' },
  {
    name: 'missed for good while it can still be paid',
    file: 'watch.js',
    from: 'p.valid_before <= head.finalTime',
    by: 'p.valid_before <= head.time + 3000n',
  },
  {
    name: 'what nobody could read counts as nothing',
    file: 'views.js',
    from: '.catch(() => null), tooLong',
    by: '.catch(() => 0n), tooLong',
  },
  { name: 'free forgets what is promised', file: 'views.js', from: 'has < held ? 0n : has - held', by: 'has' },
  {
    name: 'now and then to another wallet',
    file: 'network.js',
    from: 'to: getAddress(t.to)',
    by: "to: t.units % 5n === 0n ? '0x000000000000000000000000000000000000bAd0' : getAddress(t.to)",
  },
  {
    name: 'now and then a unit more',
    file: 'network.js',
    from: 'value: t.units.toString()',
    by: 'value: (t.units + (t.units % 5n === 0n ? 1n : 0n)).toString()',
  },
  { name: 'stopping is said to be stopped', file: 'outcomes.js', from: 'stopping: UNCERTAIN', by: 'stopping: forGood(NOT_PAID)' },
  {
    name: 'whoever is to be paid sees the plan',
    file: 'views.js',
    from: "!asks(p) && (p.seen === 'paid' || p.outcome === 'paid')",
    by: '!asks(p)',
  },
  { name: 'anybody can read a payment', file: 'payments.js', from: ' AND ${who.id} IN (p.from_user, p.to_user)`);', by: '`);' },
  {
    name: 'refused after it was taken',
    file: 'payments.js',
    from: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], signatures });',
    by: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], signatures }); if (Math.random() < 0.1) throw over();',
  },
  {
    name: 'yes before it is written down',
    file: 'payments.js',
    from: 'await takeSignatures(app, who, { rows: [await iPay(app, who, id)], signatures });',
    by: 'const kept = [await iPay(app, who, id)]; setTimeout(() => void takeSignatures(app, who, { rows: kept, signatures }).catch(() => undefined), 20);',
  },
  {
    name: 'what got lost is never sent again',
    file: 'watch.js',
    from: '(sent_at IS NULL OR sent_at < now() - ${retry} * interval',
    by: "(sent_at IS NULL OR sent_at < now() - interval '1 day' - ${retry} * interval",
  },
  {
    name: 'a bill counts what can still be taken back',
    file: 'views.js',
    from: "collectedFinal: got(shares.filter((p) => p.outcome === 'paid'))",
    by: 'collectedFinal: got(shares.filter((p) => p.seen !== null))',
  },
];

const HERE = fileURLToPath(new URL('.', import.meta.url));
const { values: v } = parseArgs({
  options: {
    service: { type: 'string', default: resolve(HERE, '../../../services/svc-personal-pay') },
    days: { type: 'string', default: '60' },
    'at-once': { type: 'string', default: '4' },
    /** `2/8`: every eighth one, from the second on. */
    part: { type: 'string', default: '1/1' },
    out: { type: 'string', default: mkdtempSync(join(tmpdir(), 'money-plants-')) },
  },
});
const [part = 1, parts = 1] = v.part.split('/').map(Number);
let missed = 0;
for (const [i, plant] of PEOPLE_PAY.entries()) {
  if (i % parts !== part - 1) continue;
  const copy = mkdtempSync(join(tmpdir(), 'money-plant-'));
  for (const what of ['dist', 'package.json']) cpSync(join(v.service, what), join(copy, what), { recursive: true });
  symlinkSync(join(resolve(v.service), 'node_modules'), join(copy, 'node_modules'));
  const path = join(copy, 'dist', plant.file);
  const text = readFileSync(path, 'utf8');
  if (text.split(plant.from).length !== 2)
    throw new Error(`"${plant.name}" fits ${text.split(plant.from).length - 1} places of ${plant.file}`);
  writeFileSync(
    path,
    text.replace(plant.from, () => plant.by),
  );
  const said = await new Promise<string>((done) => {
    const out = join(v.out, `plant-${i + 1}`);
    const words = [
      join(HERE, 'play.js'),
      '--first',
      '--from',
      '1',
      '--days',
      v.days,
      '--at-once',
      v['at-once'],
      '--service',
      copy,
      '--out',
      out,
    ];
    const child = spawn(process.execPath, words, { stdio: ['ignore', 'pipe', 'inherit'] });
    let heard = '';
    child.stdout.on('data', (some: Buffer) => (heard += some.toString()));
    child.once('close', () => done(heard));
  });
  rmSync(copy, { recursive: true, force: true });
  const caught = said.split('\n').filter((line) => /^day \d+, step/.test(line));
  if (caught.length === 0) missed++;
  process.stdout.write(`${caught.length > 0 ? 'caught' : 'MISSED'}  ${plant.name}: ${caught[0] ?? said.trim().split('\n').at(-1)}\n`);
}
process.exitCode = missed > 0 ? 1 : 0;
