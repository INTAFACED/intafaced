// One simulated iPhone on a Mac, and the hand that operates it (Hand/Hand.swift). Safari is Apple's own, with the phone's own passkeys.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const HERE = path.resolve(import.meta.dirname, '..');
const DIR = '/tmp/iphone-hand';
const run = async (command, args) => (await promisify(execFile)(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 })).stdout.trim();
const simctl = (...args) => run('xcrun', ['simctl', ...args]);

export async function until(what, ask, ms = 30_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
    const got = await Promise.resolve()
      .then(ask)
      .catch((e) => void (last = e));
    if (got) return got;
  }
  throw new Error(`${what}: not within ${ms / 1000} s${last ? `, ${last.message}` : ''}`);
}

/** The name of our app leads to this Mac alone, on the port that browsers take. */
export function leadHere(host, port) {
  execFileSync('sudo', [
    'sh',
    '-c',
    `grep -q ' ${host}$' /etc/hosts || echo '127.0.0.1 ${host}' >> /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder`,
  ]);
  const server = net.createServer((near) => {
    const far = net.connect(port, '127.0.0.1');
    near.pipe(far).pipe(near);
    for (const [a, b] of [
      [near, far],
      [far, near],
    ])
      a.on('error', () => b.destroy()).on('close', () => b.destroy());
  });
  return new Promise((done, no) => server.on('error', no).listen(443, '0.0.0.0', () => done(server)));
}

/** Builds the hand once. */
export async function buildHand() {
  const to = path.join(DIR, 'build');
  await run('xcodebuild', [
    'build-for-testing',
    '-quiet',
    '-project',
    `${HERE}/Hand.xcodeproj`,
    '-scheme',
    'Hand',
    '-sdk',
    'iphonesimulator',
    '-destination',
    'generic/platform=iOS Simulator',
    '-derivedDataPath',
    to,
  ]);
  return to;
}

export async function iphone({ cert } = {}) {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  const all = JSON.parse(await simctl('list', 'devices', 'available', '-j')).devices;
  const [system, device] = Object.entries(all)
    .filter(([name]) => /iOS/.test(name))
    .reverse()
    .flatMap(([name, list]) => list.filter((d) => /^iPhone \d+$/.test(d.name)).map((d) => [name.split('.').at(-1), d]))[0];
  const id = device.udid;
  const building = buildHand();
  await simctl('boot', id).catch(() => {});
  await simctl('bootstatus', id, '-b');
  if (cert) await simctl('keychain', id, 'add-root-cert', cert);
  // The person has set up Face ID, as on a phone of one's own.
  const face = (what, state) => simctl('spawn', id, 'notifyutil', ...(state ? ['-s', what, state] : []), '-p', what);
  await face('com.apple.BiometricKit.enrollmentChanged', '1');
  const to = await building;
  const log = openSync(path.join(DIR, 'hand.log'), 'a');
  const hand = spawn(
    'xcodebuild',
    ['test-without-building', '-project', `${HERE}/Hand.xcodeproj`, '-scheme', 'Hand', '-destination', `id=${id}`, '-derivedDataPath', to],
    { stdio: ['ignore', log, log], detached: true },
  );
  hand.unref();
  await until('the hand', () => existsSync(path.join(DIR, 'ready')), 300_000).catch((e) => {
    throw new Error(`${e.message}: ${readFileSync(path.join(DIR, 'hand.log'), 'utf8').slice(-1500)}`);
  });
  let n = 0;
  const wish = async (what, more = {}) => {
    const mine = (n += 1);
    writeFileSync(path.join(DIR, 'next.json'), JSON.stringify({ id: mine, what, ...more }));
    renameSync(path.join(DIR, 'next.json'), path.join(DIR, 'wish.json'));
    const file = path.join(DIR, `said-${mine}.json`);
    await until(`${what} ${more.label ?? ''}`, () => existsSync(file), 120_000);
    const said = JSON.parse(readFileSync(file, 'utf8'));
    if (said.no) throw new Error(`${what} ${more.label ?? ''}: ${said.no}`);
    return said.ok;
  };
  return {
    name: `${device.name}, ${system}`,
    id,
    wish,
    open: (text) => wish('open', { text }),
    tag: (bytes) => wish('tag', { text: bytes }),
    press: (label, more) => wish('press', { label, ...more }),
    type: (text, more) => wish('type', { text, ...more }),
    screen: (app) => wish('screen', app ? { app } : {}),
    /** The person looks at their phone. */
    face: () => face('com.apple.BiometricKit_Sim.pearl.match'),
    snap: (to) => simctl('io', id, 'screenshot', to).then(() => to),
    end: async () => {
      await wish('end').catch(() => {});
      await simctl('shutdown', id).catch(() => {});
    },
  };
}
