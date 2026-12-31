import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PARTS } from './parts/index.js';

/** A mistake that somebody could make, as a change to a built service. The judge has to catch it before a green day of it says anything. */
interface Plant {
  readonly name: string;
  /** In the service's own `dist`. */
  readonly file: string;
  /** Or in the one of a package that it stands on. */
  readonly in?: string;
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

const WALLET_PROMISES: readonly Plant[] = [
  {
    name: 'each part of the app has a lock of its own',
    file: 'promises.js',
    from: 'await onePerson(tx, userId);\n            await oneAtATime(tx, wallet);',
    by: 'await onePerson(tx, room + userId);\n            await oneAtATime(tx, room + wallet);',
  },
  {
    name: 'what the other part of the app promised is forgotten',
    file: 'promises.js',
    from: 'openOf(tx, wallet, seen.block)',
    by: 'openOf(tx, wallet, seen.block).then((rows) => rows.filter((row) => row.room === room))',
  },
  {
    name: 'off is answered, and new ones are agreed to',
    in: 'money-contract',
    file: 'rules.js',
    from: 'fresh.length > 0 && ward.off',
    by: 'false',
  },
  {
    name: 'off holds only once it is asked a second time',
    file: 'payers.js',
    from: 'off_since = COALESCE(payers.off_since, now())',
    by: 'off_since = CASE WHEN payers.off_since IS NULL THEN NULL ELSE now() END',
  },
  {
    name: 'off names only what one part of the app can still send',
    file: 'payers.js',
    from: 'AND ended IS NULL ORDER BY id DESC',
    by: "AND ended IS NULL AND room = 'people-pay' ORDER BY id DESC",
  },
  { name: 'each payment has a day of its own', in: 'money-contract', file: 'rules.js', from: 'used + today > day', by: 'today > day' },
  {
    name: 'a higher limit holds at once',
    in: 'money-contract',
    file: 'rules.js',
    from: 'day !== null && (holds === null || day < holds)',
    by: 'day !== null',
  },
  {
    name: 'somebody reads what others have paid',
    file: 'payers.js',
    from: 'WHERE user_id = ${userId} AND ended IS DISTINCT FROM',
    by: "WHERE ${userId} <> '' AND ended IS DISTINCT FROM",
  },
  { name: 'nobody waits for what was promised before', file: 'promises.js', from: 'if (missing.length > 0)', by: 'if (false)' },
  {
    name: 'the other part of the app can read it',
    file: 'promises.js',
    from: 'const [row] = await db `SELECT * FROM promises WHERE room = ${room} AND key = ${key}`',
    by: 'const [row] = await db `SELECT * FROM promises WHERE key = ${key}`',
  },
  {
    name: 'what nobody could see is shown as nothing',
    file: 'promises.js',
    from: 'return UNSEEN_PURSE;',
    by: "return { asOf: null, has: '0', promised: '0', free: '0', later: [] };",
  },
  { name: 'a no without a second look', file: 'promises.js', from: 'said.sure || left === 0', by: 'true' },
  {
    name: 'what has just become final counts nowhere',
    file: 'promises.js',
    from: "(ended IS NULL OR (ended = 'final' AND seen_block > ${after}))",
    by: '(ended IS NULL OR ${after} < 0)',
  },
  { name: 'final while the network can still take it back', file: 'watch.js', from: 'row.seen_block <= final.number', by: 'true' },
  {
    name: 'nobody looks whether its block still stands',
    file: 'watch.js',
    from: '(await network.stands(row.seen_block, row.seen_block_hash))',
    by: 'true',
  },
  { name: 'over while it can still be sent', file: 'watch.js', from: 'row.dies_at <= final.time', by: 'row.dies_at <= final.time + 3000n' },
  { name: 'over as of the newest block', file: 'watch.js', from: 'row.dies_at <= final.time', by: 'row.dies_at <= final.time + 26n' },
  { name: 'paid, whoever got it', file: 'network.js', from: 'args: { from: wallet, to },', by: 'args: { from: wallet },' },
  {
    name: 'the same key for somebody else',
    in: 'money-contract',
    file: 'rules.js',
    from: '!sameButTheAmount(kept.terms, asked.terms)',
    by: 'false',
  },
  { name: 'more is given back than was paid', in: 'money-contract', file: 'rules.js', from: 'all > of.paid.fact.units', by: 'false' },
  {
    name: 'what was given back before is forgotten',
    in: 'money-contract',
    file: 'rules.js',
    from: 'sum(of.back.filter(',
    by: 'sum([].filter(',
  },
  {
    name: 'free forgets what is promised',
    in: 'money-contract',
    file: 'rules.js',
    from: 'seen.has > promised ? seen.has - promised',
    by: 'true ? seen.has',
  },
  {
    name: 'a smaller amount frees the rest at once',
    in: 'money-contract',
    file: 'rules.js',
    from: 'signed.reduce((a, b) => (a > b ? a : b), 0n)',
    by: '(signed.at(-1) ?? 0n)',
  },
  {
    name: 'what begins on a later day never counts',
    in: 'money-contract',
    file: 'rules.js',
    from: 'validFrom === null || toSeconds(validFrom) <= time + SOON',
    by: 'validFrom === null',
  },
];
const OF: Readonly<Record<string, readonly Plant[]>> = { 'people-pay': PEOPLE_PAY, 'wallet-promises': WALLET_PROMISES };

const HERE = fileURLToPath(new URL('.', import.meta.url));
const { values: v } = parseArgs({
  options: {
    /** Which part they are planted in. */
    of: { type: 'string', default: 'people-pay' },
    /** The number of one of them, to play it alone. */
    only: { type: 'string' },
    days: { type: 'string', default: '60' },
    'at-once': { type: 'string', default: '4' },
    /** `2/8`: every eighth one, from the second on. */
    part: { type: 'string', default: '1/1' },
    /** Only looks whether each of them still has its place. */
    fits: { type: 'boolean', default: false },
    out: { type: 'string', default: mkdtempSync(join(tmpdir(), 'money-plants-')) },
  },
});
const [part = 1, parts = 1] = v.part.split('/').map(Number);
const [kind, plants] = [PARTS[v.of], OF[v.of]];
if (kind === undefined || plants === undefined) throw new Error(`no part is called ${v.of}`);
const service = resolve(HERE, '../../../services', kind.service);

/** Everything as it is, but for one package that can be changed. */
function modulesWith(copy: string, name: string): string {
  const [real, mine] = [join(service, 'node_modules'), join(copy, 'node_modules')];
  const link = (from: string, to: string, but: string) => {
    mkdirSync(to, { recursive: true });
    for (const one of readdirSync(from)) if (one !== but) symlinkSync(realpathSync(join(from, one)), join(to, one));
  };
  link(real, mine, '@intafaced');
  link(join(real, '@intafaced'), join(mine, '@intafaced'), name);
  const [from, to] = [realpathSync(join(real, '@intafaced', name)), join(mine, '@intafaced', name)];
  mkdirSync(to);
  for (const what of ['dist', 'package.json']) cpSync(join(from, what), join(to, what), { recursive: true });
  symlinkSync(join(from, 'node_modules'), join(to, 'node_modules'));
  return to;
}
let missed = 0;
for (const [i, plant] of plants.entries()) {
  if (v.only === undefined ? i % parts !== part - 1 : i !== Number(v.only) - 1) continue;
  const copy = mkdtempSync(join(tmpdir(), 'money-plant-'));
  for (const what of ['dist', 'package.json']) cpSync(join(service, what), join(copy, what), { recursive: true });
  if (plant.in === undefined) symlinkSync(join(service, 'node_modules'), join(copy, 'node_modules'));
  const path = join(plant.in === undefined ? copy : modulesWith(copy, plant.in), 'dist', plant.file);
  const text = readFileSync(path, 'utf8');
  if (text.split(plant.from).length !== 2)
    throw new Error(`"${plant.name}" fits ${text.split(plant.from).length - 1} places of ${plant.file}`);
  writeFileSync(
    path,
    text.replace(plant.from, () => plant.by),
  );
  if (v.fits) {
    rmSync(copy, { recursive: true, force: true });
    continue;
  }
  const said = await new Promise<string>((done) => {
    const out = join(v.out, `plant-${i + 1}`);
    const words = [
      join(HERE, 'play.js'),
      '--first',
      '--part',
      v.of,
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
