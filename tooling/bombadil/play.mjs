// Plays on one of a walk's machines: a person who may trade, the world around the app, and Bombadil in it. Called by a walk's step (bombadil.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PLANTS } from './plants.mjs';
import { asked } from './shorten.mjs';
import { beside, told } from './tested.mjs';
import { world } from './world.mjs';

/** One version, checked against the sum GitHub publishes with it. */
export const BOMBADIL = {
  version: '0.9.0',
  sha256: '8c5d4a2963a2856931f3251630c5627b8b5e84cd1c5f02f0198f6db23c00b7a4',
  types: '433dfb20d8b36ac6b5db7f048415dd8388a08cb97306e44fe0d4194dca152b57',
};
const here = import.meta.dirname;
const sum = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function got(dir) {
  const from = `https://github.com/antithesishq/bombadil/releases/download/v${BOMBADIL.version}`;
  const files = [
    ['bombadil', 'bombadil-x86_64-linux', BOMBADIL.sha256],
    ['package.tgz', 'bombadil-npm-package.tar.gz', BOMBADIL.types],
  ];
  await Promise.all(
    files.map(async ([name, asset, wanted]) => {
      const file = path.join(dir, name);
      if (!existsSync(file)) {
        const r = await fetch(`${from}/${asset}`);
        if (!r.ok) throw new Error(`Bombadil can't be loaded: HTTP ${r.status}`);
        writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      }
      if (sum(file) !== wanted) throw new Error(`${asset} is not the file its makers published`);
    }),
  );
  chmodSync(path.join(dir, 'bombadil'), 0o755);
  return path.join(dir, 'bombadil');
}

/** One thumb instead of a desk. */
export const PHONE = { room: '/home', size: [390, 844] };
/** The rooms where money lives, in place of the desk. */
export const MONEY = { room: '/money', mood: 'money' };

/** `again` plays one list of presses and looks at one rule only: `{ list, rule, as, quiet }` (again.ts). It ends when the rule breaks or nothing more comes. */
export async function play({
  kit,
  minutes = 3,
  room = '/trade/futures',
  size = [1710, 980],
  mood = 'all',
  start = 'day',
  plant = null,
  dir = path.join(process.env.RUNNER_TEMP, 'bombadil'),
  again = null,
}) {
  mkdirSync(dir, { recursive: true });
  const bin = await got(dir);
  // The person allows everything once, so that no run ends at a question only a wallet can answer.
  if (!globalThis.__ready?.jar) {
    const t = await kit.another();
    await t.long('SOL', 300, { limit: 100, stop: 90 });
    await t.page.goto(kit.PUBLIC + room);
    await t.settle();
    const kept = await t.page.evaluate(() =>
      Object.fromEntries(Object.entries(localStorage).filter(([k]) => !/\.next\.(candles|list\.)|unsent-orders/.test(k))),
    );
    await t.page.close();
    const cookies = (await t.ctx.cookies()).filter((c) => c.domain.endsWith(kit.ZONE));
    const jar = new Map(
      cookies.map((c) => [
        `${c.name} ${c.path}`,
        `${c.name}=${c.value}; Path=${c.path}; Secure; SameSite=${c.sameSite}${c.httpOnly ? '; HttpOnly' : ''}`,
      ]),
    );
    globalThis.__ready = { owner: t.user, jar, kept, book: {} };
    await t.ctx.close();
  }
  let child = null;
  const w = await world({
    kit,
    ...globalThis.__ready,
    mood,
    start,
    plant: plant ? PLANTS[plant] : null,
    over: () => child?.kill('SIGINT'),
  });
  const chrome = path.join(dir, `chrome-${w.at.split(':')[1]}.sh`);
  const real = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test').chromium.executablePath();
  writeFileSync(
    chrome,
    `#!/bin/sh\nexec "${real}" "$@" --no-sandbox --host-resolver-rules="MAP *.${kit.ZONE}:443 ${w.at}" --ignore-certificate-errors-spki-list=${kit.here.spki} --font-render-hinting=none\n`,
  );
  chmodSync(chrome, 0o755);
  const out = path.join(dir, `run-${Date.now()}`);
  const common = ['--headless', '--no-sandbox', '--width', String(size[0]), '--height', String(size[1]), '--output-path', out];
  const origin = `${kit.PUBLIC}/__world/begin?room=${encodeURIComponent(room)}`;
  let spec = path.join(here, 'rules.ts');
  if (again) {
    const { list, rule, ...how } = again;
    writeFileSync(
      `${out}.ts`,
      `export { ${rule} } from ${JSON.stringify(spec)};\nimport { again } from ${JSON.stringify(path.join(here, 'again.ts'))};\nexport const actions = again(${JSON.stringify(list.map(asked))}, ${JSON.stringify({ rule, ...how })});\n`,
    );
    spec = `${out}.ts`;
  }
  const limit = ['--time-limit', `${Math.round(minutes * 60)}s`, ...(again ? ['--exit-on-violation'] : [])];
  const args = ['browser', 'test', ...common, ...limit, origin, spec];
  child = spawn(bin, args, { env: { ...process.env, CHROME: chrome, RUST_LOG: process.env.RUST_LOG ?? 'info' }, cwd: here });
  let said = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += d));
  const code = await new Promise((end) => child.on('close', end));
  writeFileSync(`${out}.log`, said);
  const states = existsSync(out) ? spawnSync(bin, ['trace', out, '--json'], { encoding: 'utf8', maxBuffer: 1 << 30 }).stdout : '';
  writeFileSync(`${out}.jsonl`, states);
  w.close();
  if (w.log().failed.length) throw new Error(`the world failed: ${[...new Set(w.log().failed)].slice(0, 3).join(' | ')}`);
  const seen = states
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((one) => one.metadata);
  const result = told(seen, w.log());
  // Who was signed out stays it, so the next game begins with a sign-in of its own.
  if (result.broken.staysSignedIn) globalThis.__ready = null;
  if (plant && !again && !result.broken[PLANTS[plant].rule])
    writeFileSync(`${out}.missed.json`, JSON.stringify(beside(seen, PLANTS[plant].rule)));
  return { code, out, bin, log: w.log(), said, ...result };
}
