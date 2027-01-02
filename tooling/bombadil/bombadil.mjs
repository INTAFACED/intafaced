#!/usr/bin/env node
/**
 * Lets Bombadil (antithesishq/bombadil) use the whole app for some minutes in ways nobody would think of, on GitHub's free machines, with TEST money:
 * hundreds of presses a minute on the desk, prices that jump, answers that get lost, the same person on another device. What the screen says is compared
 * with what the exchange holds the whole time (rules.ts). A fault comes back as the shortest list of presses that shows it, with a picture.
 *
 *   node tooling/bombadil/bombadil.mjs [--branch <pushed branch>]     a hunt of 4 minutes on seven machines at once: the desk, the phone, the money rooms, and two people who share one browser, about 9 minutes in all
 *        [--minutes 4] [--mood fair|storm|"two devices"|all|money|"two people"] [--phone] [--room /trade/futures] [--start "ten trades"]   without it the games go round the STARTS in world.mjs
 *        [--like-beta]    the exchange covers each part that fills by itself, as on the beta. Without it that is left to our own service, as on the real one
 *        [--machines 6]   the same hunt on so many at once: how to meet something again that the night found near money
 *   node tooling/bombadil/bombadil.mjs plants ["a wait, a wallet"] [--branch <b>] puts faults in on purpose, all or those that begin so: each has to be caught by its rule, or it is blind
 *   node tooling/bombadil/bombadil.mjs night [<run>]   on the Linux box: what a night found near money, with its steps, amounts and pictures. Without a number the last one
 *
 * Ends with 2 when something is broken. "NOT TESTED" means that nothing the rule judges came up: then it says nothing, and never "fine".
 * When to use it: after a change to how orders, trades, stops or money are sent or shown. What you built should be a rule here when it has one of these:
 * a fact the exchange also holds, something that may never happen twice, a wait that has to end (README.md says how, in ten lines).
 */
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, globSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLANTS } from './plants.mjs';
import { reached } from './tested.mjs';
import { STARTS } from './world.mjs';

const args = process.argv.slice(2);
const option = (name, otherwise) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : otherwise);
if (args.includes('--help')) {
  console.log(
    readFileSync(import.meta.filename, 'utf8')
      .split('/**')[1]
      .split('*/')[0]
      .replace(/^ \* ?/gm, ''),
  );
  process.exit(0);
}
const plants = args.includes('plants');
const dir = mkdtempSync(path.join(os.tmpdir(), 'bombadil-'));
/** Opens every box that came back and prints what is in it. Gives how many faults those were. */
function opened(key) {
  let broken = 0;
  const hunts = [];
  const boxes = globSync('**/*.sealed', { cwd: dir }).sort();
  // Several machines may have played the same: then the folder they came in tells them apart.
  const same = new Set(boxes.map((box) => path.basename(box))).size < boxes.length;
  for (const box of boxes) {
    const into = path.join(dir, `${same ? `${path.dirname(box).replaceAll('/', '-')}-` : ''}${path.basename(box, '.sealed')}`);
    execFileSync('bash', [path.join(import.meta.dirname, '../ci/sealed.sh'), 'open', path.join(dir, box), into], {
      env: { ...process.env, SEAL_KEY: key },
    });
    const found = JSON.parse(readFileSync(path.join(into, 'faults.json'), 'utf8'));
    broken += found.faults.length;
    if (found.situations) hunts.push(found);
    console.log(`\n# ${path.basename(into)}\n${readFileSync(path.join(into, 'report.md'), 'utf8')}\n(${into})`);
  }
  if (hunts.length > 1) console.log(`\n${reached(hunts)}`);
  return { boxes, broken };
}
if (args[0] === 'night') {
  const key = path.join(os.homedir(), '.config/intafaced/bombadil-night.pem');
  if (!existsSync(key)) throw new Error('only the Linux box holds the key that opens a night');
  const gh = (...all) => execFileSync('gh', [...all, '-R', 'INTAFACED/intafaced'], { encoding: 'utf8' });
  const last = [
    'run',
    'list',
    '--workflow',
    'bombadil-nightly.yml',
    '--status',
    'completed',
    '--limit',
    '1',
    '--json',
    'databaseId',
    '--jq',
    '.[0].databaseId',
  ];
  const run = args[1] ?? gh(...last).trim();
  gh('run', 'download', run, '--pattern', 'bombadil-*', '--dir', dir);
  const { boxes } = opened(key);
  const met = globSync('**/found-*.json', { cwd: dir }).map((file) => JSON.parse(readFileSync(path.join(dir, file), 'utf8')));
  const near = met.filter((one) => one.faults.some((fault) => fault.private)).length;
  console.log(
    boxes.length
      ? '\nThis stays off the public repository until it is repaired.'
      : near
        ? `Run ${run} found something near money in ${near} of ${met.length} hunts and kept nothing of it: it is older than this command.`
        : met.length
          ? `Run ${run} found nothing near money in ${met.length} hunts.`
          : `Run ${run} left no answer, so it says nothing.`,
  );
  process.exit(0);
}
// A walk's steps and answers are public. What a hunt finds is sealed to a key that lives in this folder alone.
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 4096,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
writeFileSync(path.join(dir, 'key.pem'), privateKey, { mode: 0o600 });

const minutes = Number(option('minutes', 4));
if (!(minutes > 0 && minutes <= 5))
  throw new Error('a step of a walk ends after 9 minutes, and half of them belong to making a fault short: --minutes is 5 at most');
if (option('start') && !STARTS[option('start')]) throw new Error(`--start is one of: ${Object.keys(STARTS).join(', ')}`);
const how = { minutes, start: option('start'), ...(option('room') && { room: option('room') }) };
const phone = args.includes('--phone');
const mood = option('mood');
const machines = Number(option('machines', 1));
if (!(machines >= 1 && machines <= 8)) throw new Error('--machines is 8 at most: others walk here too');
// `plants "a wait, a wallet"` plays only what begins like one of them.
const after = args[args.indexOf('plants') + 1];
const only = plants && after && !after.startsWith('--') ? after : '';
const names = Object.keys(PLANTS).filter((name) => only.split(/,(?! *on the phone) */).some((begins) => name.startsWith(begins)));
if (!names.length) throw new Error(`no planted fault begins with "${only}": ${Object.keys(PLANTS).join(', ')}`);
const jobs = plants
  ? Array.from({ length: Math.min(8, names.length) }, (_, i) => ({ plants: names.filter((_name, n) => n % 8 === i) }))
  : mood || phone
    ? Array.from({ length: machines }, () => ({ ...how, ...(mood === 'money' && { room: '/money' }), mood: mood ?? 'all', phone }))
    : [
        { ...how, mood: 'all' },
        ...['fair', 'all'].map((one) => ({ ...how, mood: one, phone: true })),
        { ...how, room: '/money', mood: 'money' },
        { ...how, mood: 'money', phone: true },
        { ...how, mood: 'two people' },
        { ...how, mood: 'two people', phone: true },
      ];
// Without --start the games go round the starts, and each machine begins where the one before it ends.
for (const [i, job] of jobs.entries()) job.from = i * Math.ceil(minutes);
const files = jobs.map((job, i) => {
  const file = path.join(dir, `hunt-${i + 1}.js`);
  writeFileSync(
    file,
    `const { step } = await import(process.cwd() + '/tooling/bombadil/step.mjs');\nawait step({ kit, print, job: ${JSON.stringify(job)}, pub: ${JSON.stringify(publicKey)} });\n`,
  );
  return file;
});
const walk = path.join(import.meta.dirname, '../walk/walk.mjs');
const branch = option('branch');
const ran = spawn(
  process.execPath,
  [
    walk,
    'run',
    ...files,
    '--own-prices',
    ...(args.includes('--like-beta') ? [] : ['--like-real']),
    '--into',
    dir,
    ...(branch ? ['--branch', branch] : []),
  ],
  {
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
let said = '';
ran.stdout.on('data', (d) => (said += d));
await new Promise((end) => ran.on('close', end));

const { boxes, broken } = opened(path.join(dir, 'key.pem'));
if (boxes.length < jobs.length) {
  console.log(said.slice(-4000));
  console.log(`\nOnly ${boxes.length} of ${jobs.length} hunts came back, so this says nothing about the others.`);
  process.exitCode = 1;
} else process.exitCode = broken ? 2 : 0;
