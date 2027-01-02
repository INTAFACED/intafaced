// Plays on one of a walk's machines: a person who may trade, the world around the app, and Bombadil in it. Called by a walk's step (bombadil.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PLANTS } from './plants.mjs';
import { asked } from './shorten.mjs';
import { beside, told } from './tested.mjs';
import { EMPTY, world } from './world.mjs';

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
/** Somebody signs out, and somebody else signs in at the same browser. */
export const TWO = { mood: 'two people' };

const quoted = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** What only this one may see. `find` is held against the page without its commas. */
const marksOf = ({ who, user }, { half, level, rings }, handle) => [
  { what: 'name', find: handle },
  { what: 'name', find: quoted(who.email) },
  { what: 'wallet', find: `${user.slice(0, 6)}(?:${user.slice(6, -4)}|[^0-9a-z]{1,3})${user.slice(-4)}` },
  { what: 'half-written order', find: quoted(half) },
  { what: 'drawing', find: quoted(level) },
  { what: 'alert', find: quoted(rings) },
];
/** Two people who both know this browser, each with a trade, a level on the chart, an alert and an amount that only they type. */
async function twoPeople(kit, room) {
  const t = await kit.another();
  const [people, kept] = [[], {}];
  for (const own of [
    { half: '1391.37', level: 'Ada waits here', rings: '61353' },
    { half: '1577.73', level: 'Bo waits here', rings: '58647' },
  ]) {
    if (people.length) {
      const who = kit.freshTester();
      // Only the sign-in goes. What this browser knows of its people stays, so that both may come back without a code from their mail.
      await t.ctx.clearCookies({ name: 'ifc_rt' });
      await kit.signUp(t, who);
      Object.assign(t, { who, user: (await kit.getFunded(t)).address.toLowerCase() });
      await kit.allowTrading(t);
    }
    await t.long('SOL', 300, { limit: 100, stop: 90 });
    await t.page.goto(kit.PUBLIC + room);
    await t.settle();
    // The key that trades belongs to this sign-in, so it is read before there is another one.
    const mine = await t.page.evaluate(() =>
      Object.fromEntries(Object.entries(localStorage).filter(([k]) => !/\.next\.(candles|list\.)|unsent-orders/.test(k))),
    );
    const sign = { identifier: t.who.email, password: t.who.password };
    const said = await t.page.evaluate(
      async ({ sign, rings }) => {
        const post = async (at, body, token) => {
          const r = await fetch(`/api/${at}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
            body: JSON.stringify(body),
          });
          return { status: r.status, said: await r.json().catch(() => null) };
        };
        const token = (await post('identity/trpc/auth.login', sign)).said?.result?.data?.accessToken;
        const up = Number(rings) > 60000;
        const alert = {
          kind: 'price',
          market: { kind: 'venue', symbol: 'BTC-PERP' },
          direction: up ? 'above' : 'below',
          condition: up ? 'crossing_up' : 'crossing_down',
          targetPrice: rings,
          frequency: 'every_crossing',
        };
        const named = await fetch('/api/identity/trpc/handle.get', { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
        return { alert: (await post('notify/trpc/notify.createAlert', alert, token)).status, handle: named?.result?.data?.handle };
      },
      { sign, rings: own.rings },
    );
    if (said.alert !== 200 || !said.handle) throw new Error(`no alert or no name for this person: ${JSON.stringify(said)}`);
    const id = Object.keys(mine)
      .find((k) => k.includes('kept-trading-key'))
      .split(':')[1];
    Object.assign(kept, mine, {
      [`intafaced.next.${id}.desk:drawings:BTC-PERP`]: JSON.stringify([
        { id: `own${people.length}`, shape: 'level', at: [{ t: Date.now(), p: 60100 + people.length * 100 }], words: own.level },
      ]),
    });
    people.push({ id, owner: t.user, sign, marks: marksOf(t, own, said.handle) });
  }
  return { t, kept, people };
}

/**
 * A game can end the permission to trade: somebody signs out, or takes it back. Another takes every dollar out of trading. The game after it needs people who
 * can trade, so it begins with new ones, once. So does one that never began. `anew` says so in the report: a permission or money that goes by itself would show there as a number that is too high.
 */
const cannotTrade = (why) => ['signer_not_authorised', EMPTY, NEVER].some((one) => String(why).includes(one));
/** The browser gave up before the world stood. Its game has no steps, and would count as one in which nothing was wrong. */
const NEVER = 'the game never began';
export async function play(how) {
  try {
    return await game(how);
  } catch (e) {
    if (!cannotTrade(e?.message)) throw e;
    globalThis.__ready = null;
    return { ...(await game(how)), anew: 1 };
  }
}

/** `again` plays one list of presses and looks at one rule only: `{ list, rule, as, quiet }` (again.ts). It ends when the rule breaks or nothing more comes. */
async function game({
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
  const two = mood === TWO.mood;
  if (!!globalThis.__ready?.people !== two) globalThis.__ready = null;
  // The person allows everything once, so that no run ends at a question only a wallet can answer.
  if (!globalThis.__ready?.jar) {
    const { t, kept, people } = two ? await twoPeople(kit, room) : { t: await kit.another() };
    if (!two) {
      await t.long('SOL', 300, { limit: 100, stop: 90 });
      await t.page.goto(kit.PUBLIC + room);
      await t.settle();
    }
    const own =
      kept ??
      (await t.page.evaluate(() =>
        Object.fromEntries(Object.entries(localStorage).filter(([k]) => !/\.next\.(candles|list\.)|unsent-orders/.test(k))),
      ));
    await t.page.close();
    const cookies = (await t.ctx.cookies()).filter((c) => c.domain.endsWith(kit.ZONE));
    const jar = new Map(
      cookies.map((c) => [
        `${c.name} ${c.path}`,
        `${c.name}=${c.value}; Path=${c.path}; Secure; SameSite=${c.sameSite}${c.httpOnly ? '; HttpOnly' : ''}`,
      ]),
    );
    globalThis.__ready = { owner: people?.[0].owner ?? t.user, jar, kept: own, people, book: {} };
    await t.ctx.close();
  }
  let [child, ended] = [null, false];
  const w = await world({
    kit,
    ...globalThis.__ready,
    mood,
    start,
    plant: plant ? PLANTS[plant] : null,
    over: () => {
      ended = true;
      child?.kill('SIGINT');
    },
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
  if (!w.log().ready) throw new Error(NEVER);
  const seen = states
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((one) => one.metadata);
  const result = told(seen, w.log());
  // Who was signed out stays it, so the next game begins with a sign-in of its own.
  if (result.broken.staysSignedIn || (!two && w.log().weather.some((one) => one.kind === 'sign-in ends'))) globalThis.__ready = null;
  // What else turned red beside a planted fault is kept too: it may be a fault of its own.
  if (plant && !again && (!result.broken[PLANTS[plant].rule] || Object.keys(result.broken).length > 1))
    writeFileSync(
      `${out}.missed.json`,
      JSON.stringify({
        looks: beside(seen, PLANTS[plant].rule, Object.keys(result.broken)),
        judge: w.log().looked,
        weather: w.log().weather,
      }),
    );
  return { code, out, bin, start, ended, log: w.log(), said, ...result };
}
