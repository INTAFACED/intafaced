// The part of a walk that runs on GitHub's machine (.github/workflows/walk.yml). `settings` prints how the stack starts;
// as the action's main it opens a signed-in tester, then takes one step after another from its walks/ branch, or walks the part of the day that
// START names (day.mjs) and leaves what it found in RUNNER_TEMP/day.
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate, createECDH, createHash } from 'node:crypto';
import { cpSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as kit from './kit.mjs';
import { invited } from './invited.mjs';
import { pretendTelegram } from './telegram.mjs';

const IDLE_MIN = 15;
const STEP_MIN = 9;
const IN_S = 40;
const AGAIN_S = 90;
const app = (file) => import(pathToFileURL(path.resolve(file)).href);
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]}: ${(r.stderr || '').trim().slice(0, 300)}`);
  return r.stdout.trim();
};

/** The beta's own settings, read from the version being walked, with a name that leads nowhere and wallets at the TEST provider. */
async function settings() {
  const { stackEnv } = await app('tooling/beta/beta-host.mjs');
  const { partSettings, ROOMS } = await app('tooling/beta/beta-rooms-list.mjs');
  const { ownPrices, likeReal } = JSON.parse(readFileSync('.walk/START', 'utf8'));
  const env = {
    ...stackEnv({ state: process.env.LOCAL_STACK_STATE }, {}, false, null),
    LOCAL_STACK_PUBLIC_ORIGIN: kit.PUBLIC,
    LOCAL_STACK_USER_VENUE: ownPrices ? 'practice-test' : 'practice',
    ...(ownPrices && likeReal && { TEST_VENUE_LIKE_REAL: 'on' }),
    LOCAL_STACK_PG_DURABLE: '0',
    // Also those that wait before the beta may have them: here is where they pass.
    LOCAL_STACK_ROOMS: 'all',
    ...partSettings('all'),
    BETA_PUSH_GATEWAY: 'off',
    // A leader is paid by what their members trade here, so their part is on every order.
    LOCAL_STACK_PARTNER_DESK_URL: `http://127.0.0.1:${ROOMS.find((room) => room.service === 'svc-partner-desk').port}`,
    // No message leaves this machine: what a phone would get is written down, and `kit.phone()` reads it.
    NOTIFY_PUSH_TEST_OUTBOX: path.join(process.env.LOCAL_STACK_STATE, 'push-outbox.log'),
    // And what a Telegram chat would get is on the pretend Telegram's own page (`kit.TELEGRAM`).
    LOCAL_STACK_TELEGRAM_API: kit.TELEGRAM,
    NOTIFY_PUSH_PUBLIC_KEY: createECDH('prime256v1').generateKeys('base64url'),
  };
  delete env.LOCAL_STACK_EMBEDDED_WALLET_WALKERS;
  for (const [name, value] of Object.entries(env)) console.log(`${name}=${value}`);
}

/**
 * The pages beside the app, kept by the beta's own keeper (beta-rooms.mjs) on their practice networks, under names that lead nowhere. They start
 * beside the first tester. `page` says where one stands once it answers, and why not when it doesn't. Each stands under its public name, or
 * under its own when only the app's front door asks it.
 */
async function rooms(state, sha) {
  const { ROOMS } = await app('tooling/beta/beta-rooms-list.mjs');
  const { keep, roomPaths } = await app('tooling/beta/beta-rooms.mjs');
  const paths = { ...roomPaths(path.join(process.env.RUNNER_TEMP, 'rooms')), stackSecrets: path.join(state, 'secrets.json') };
  mkdirSync(paths.rooms, { recursive: true });
  writeFileSync(paths.status, JSON.stringify({ state: 'up', sha }));
  writeFileSync(paths.userVenue, 'practice');
  writeFileSync(paths.stackSettings, 'LOCAL_STACK_USER_VENUE=practice');
  return Object.fromEntries(
    ROOMS.map((room) => {
      const began = Date.now();
      const settings = Object.fromEntries(Object.entries(room.settings).map(([name, value]) => [name, kit.nameHere(value)]));
      // The pretend web shop of `kit.webShop()` is the only one that Get paid sends messages to.
      if (room.name === 'get-paid') settings.GET_PAID_HOOK_ORIGINS = kit.WEB_SHOP;
      const kept = keep({ ...room, settings }, { paths, say: (line) => console.log(`${room.name}: ${line} (${Date.now() - began} ms)`) });
      const answers = () =>
        fetch(`http://127.0.0.1:${room.port}/`, { redirect: 'manual' }).then(
          () => true,
          () => false,
        );
      const log = (name) => {
        try {
          return readFileSync(path.join(paths.rooms, room.name, name), 'utf8').slice(-1500);
        } catch {
          return '';
        }
      };
      let up = false;
      const page = async () => {
        while (!(up ||= await answers())) {
          if (kept.state.tries > 1) return { why: `${room.is}: ${kept.state.last}\n${log('practice.log')}\n${log('service.log')}` };
          await kit.wait(250);
        }
        return { port: room.port };
      };
      return [room.host ? kit.nameHere(room.host) : room.name, page];
    }),
  );
}

/** An iPhone trusts a server only with this word in its paper. */
const PHONE_CERT = ['-addext', 'extendedKeyUsage=serverAuth'];
/** What a server says of its own connection only. HTTP/2 refuses an answer that carries one. */
const OF_ONE_LINE = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade']);
/**
 * What the app's front door adds for somebody who passed the login in front of the beta (beta-front.mjs: `outerLoginBody`, `shortSignUpBody`): who they
 * are, signed with this stack's own TEST secret. Null: it is another call, or nobody passed, and the call goes on as it came.
 */
export async function passedBody(req, body, { ticketOf, secrets }) {
  const call = /^\/api\/identity\/trpc\/(auth\.(?:outerLogin|signUpShort))$/.exec(String(req.url).split('?')[0])?.[1];
  const email = new RegExp(`(?:^|;\\s*)${kit.PASSED_COOKIE}=([^;]+)`).exec(String(req.headers.cookie ?? ''))?.[1];
  if (!call || !email || req.method !== 'POST') return null;
  const ticket = ticketOf(secrets(), decodeURIComponent(email));
  return Buffer.from(JSON.stringify(call === 'auth.outerLogin' ? { ticket } : { ...JSON.parse(body.toString('utf8')), passed: ticket }));
}
/** Stands where the beta's front stands: TLS under the public names, on this machine only. */
async function door(ports, beside, phone) {
  const dir = path.join(process.env.RUNNER_TEMP, 'door');
  mkdirSync(dir, { recursive: true });
  const [key, cert] = [path.join(dir, 'key.pem'), path.join(dir, 'cert.pem')];
  const made = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-keyout', key, '-out', cert];
  sh('openssl', [
    'req',
    '-x509',
    ...made,
    '-subj',
    `/CN=${kit.HOST}`,
    '-addext',
    `subjectAltName=DNS:*.${kit.ZONE}`,
    ...(phone ? PHONE_CERT : []),
  ]);
  const { appRequestHeaders, outerLoginTicket } = await app('tooling/beta/beta-front.mjs');
  const { outerLoginKey } = await app('tooling/scripts/short-way-in.mjs');
  const passes = {
    ticketOf: (secrets, email) => outerLoginTicket(outerLoginKey(secrets), email),
    secrets: () => JSON.parse(readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'secrets.json'), 'utf8')),
  };
  const site = { upstreamHost: `localhost:${ports.customer}`, upstreamOrigin: `http://localhost:${ports.customer}` };
  const headers = (req, upgrade) =>
    appRequestHeaders(req.headers, { upgrade, peer: req.socket.remoteAddress, site, publicOrigin: kit.PUBLIC });
  /** As the beta's front asks one of the pages beside the app: under its own name, and no caller says it is a service of ours. */
  const besideHeaders = (req) => {
    const publicOrigin = `https://${req.headers.host}`;
    const own = { upstreamHost: req.headers.host, upstreamOrigin: publicOrigin };
    const all = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress, site: own, publicOrigin });
    return {
      ...Object.fromEntries(Object.entries(all).filter(([name]) => !name.startsWith('x-intafaced-'))),
      'x-forwarded-proto': 'https',
    };
  };
  // People reach the beta over HTTP/2, and after a cut of the line a browser behaves otherwise over that than over HTTP/1.1. Sockets still come over 1.1.
  const server = http2.createSecureServer({ key: readFileSync(key), cert: readFileSync(cert), allowHTTP1: true }, async (asked, res) => {
    const plain = Object.fromEntries(Object.entries(asked.headers).filter(([name]) => !name.startsWith(':')));
    const req = { headers: { host: asked.headers[':authority'], ...plain }, socket: asked.socket };
    const page = req.headers.host !== kit.HOST && (beside[req.headers.host] ?? (() => ({ why: 'Nothing stands under this name here.' })));
    const { port, why } = page ? await page() : { port: ports.customer };
    if (why) return void res.writeHead(502, { 'content-type': 'text/plain' }).end(why);
    const on = page ? besideHeaders(req) : headers(req, false);
    let passed = null;
    if (!page && asked.method === 'POST' && /\/auth\.(outerLogin|signUpShort)$/.test(asked.url.split('?')[0])) {
      const parts = [];
      for await (const part of asked) parts.push(part);
      const came = Buffer.concat(parts);
      passed = (await passedBody({ method: asked.method, url: asked.url, headers: req.headers }, came, passes)) ?? came;
      Object.assign(on, { 'content-type': 'application/json', 'content-length': String(passed.length) });
      delete on['transfer-encoding'];
    }
    const up = http.request({ host: '127.0.0.1', port, method: asked.method, path: asked.url, headers: on }, (from) => {
      res.writeHead(from.statusCode, Object.fromEntries(Object.entries(from.headers).filter(([name]) => !OF_ONE_LINE.has(name))));
      from.pipe(res);
    });
    up.on('error', () => (res.headersSent ? (res.stream ?? res).destroy() : res.writeHead(502).end('the app does not answer')));
    res.on('close', () => up.destroy());
    if (passed) up.end(passed);
    else asked.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(ports.customer, '127.0.0.1', () => {
      const lines = Object.entries(headers(req, true)).flatMap(([name, value]) => [].concat(value).map((one) => `${name}: ${one}`));
      up.write(`${[`${req.method} ${req.url} HTTP/1.1`, ...lines].join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const [a, b] of [
      [up, socket],
      [socket, up],
    ])
      a.on('error', () => b.destroy()).on('close', () => b.destroy());
  });
  // Apple's simulator has no list of names and ports of its own: it asks the Mac, and comes to the usual one.
  if (phone === 'iphone') await new Promise((up) => server.listen(443, up));
  else await new Promise((up) => server.listen(0, '127.0.0.1', up));
  const shown = readFileSync(cert, 'utf8');
  const spki = new X509Certificate(shown).publicKey.export({ type: 'spki', format: 'der' });
  return { door: `127.0.0.1:${server.address().port}`, cert: shown, spki: createHash('sha256').update(spki).digest('base64') };
}

/** Sends a folder as an artifact of this run, with the pinned upload action the workflow already brought. */
function sender(env) {
  const pinned = path.join(env.RUNNER_WORKSPACE, '..', '_actions', 'actions', 'upload-artifact');
  const main = globSync('*/dist/upload/index.js', { cwd: pinned }).map((file) => path.join(pinned, file))[0];
  if (!main) throw new Error('the workflow no longer brings actions/upload-artifact');
  // Its own defaults, which the runner would have filled in.
  const asks = readFileSync(path.join(main, '..', '..', '..', 'action.yml'), 'utf8').split(/^outputs:/m)[0];
  const usual = [...asks.matchAll(/^ {2}([\w-]+):\n(?:(?: {4}.*)?\n)*? {4}default: '?([^'\n]*)'?$/gm)].map(([, name, value]) => [
    name,
    value,
  ]);
  return async (name, dir) => {
    for (let go = 1; ; go++) {
      const mine = { name, path: dir, 'retention-days': 1, 'compression-level': 1, overwrite: go > 1 };
      const inputs = Object.fromEntries(
        [...usual, ...Object.entries(mine)].map(([input, value]) => [`INPUT_${input.toUpperCase()}`, String(value)]),
      );
      const child = spawn(process.execPath, [main], { env: { ...env, ...inputs }, stdio: ['ignore', 'pipe', 'pipe'] });
      let said = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += d));
      const code = await new Promise((end) => child.on('close', end));
      if (code === 0) return;
      if (go === 3) throw new Error(`the answer could not be sent: ${kit.unspoken(said).replace(/%0A/g, ' ').slice(0, 1500)}`);
      await kit.wait(1000);
    }
  };
}

/** Pictures and notes a step wrote under /tmp by itself come back with its answer. */
function strays(since, into) {
  const seen = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory() && !/^(playwright|\.|snap|systemd|puppeteer)/.test(e.name)) seen(file);
      else if (e.isFile() && /\.(png|jpe?g|webp|webm|json|txt|md|csv|html)$/.test(e.name) && statSync(file).mtimeMs >= since)
        cpSync(file, path.join(into, e.name));
    }
  };
  try {
    seen('/tmp');
  } catch {}
}

/**
 * One part of the trader's day. Beside its pictures it leaves rows.json for the page (tooling/beta/beta-day.mjs), and the same as a report in the
 * shape of Playwright's, so that main's alarm names a broken row like every other walk (tooling/ci/main-trust.mjs).
 */
async function walkDay({ app: sha, day: part }, person, out) {
  mkdirSync(out, { recursive: true });
  kit.here.out = out;
  const leave = ({ rows, tally }) => {
    const specs = rows.map(({ row, parts }) => {
      const broken = parts.filter((one) => one.state === 'broken');
      const message = broken.map((one) => `${one.what}: ${one.why}`).join(' · ');
      const result = { status: message ? 'failed' : 'passed', ...(message && { error: { message } }) };
      return { title: row, file: `day-${part}`, tests: [{ status: message ? 'unexpected' : 'expected', results: [result] }] };
    });
    writeFileSync(path.join(out, 'rows.json'), JSON.stringify({ sha, part, rows, ...(tally && { tally }) }));
    writeFileSync(path.join(out, 'report.json'), JSON.stringify({ suites: [{ file: `day-${part}`, specs }] }));
    return specs.every((one) => one.tests[0].status === 'expected');
  };
  const print = (...said) => console.log(...said);
  const nobody = [
    { row: 'Sign up', parts: [{ what: 'Somebody new gets in', state: 'broken', why: 'nobody got in, twice' }], pictures: [] },
  ];
  // The day where things go wrong has a list of what must be seen, and until it was seen its report says that it wasn't.
  if (part === 'interrupted') {
    const { judged, walked } = await import('./interrupted.mjs');
    leave(judged(person ? [] : nobody));
    return person ? leave(await walked({ ...person, print })) : false;
  }
  const { day } = await import('./day.mjs');
  return leave({ rows: person ? await day(part, { ...person, print }) : nobody });
}

async function stand() {
  const env = { ...process.env };
  for (const name of Object.keys(process.env)) if (/TOKEN|ACTIONS_(RUNTIME|RESULTS|CACHE)|SANCTIONS/.test(name)) delete process.env[name];
  const walk = path.resolve('.walk');
  const { STACK_PORTS } = await app('tooling/scripts/local-test-facts.mjs');
  const root = path.join(env.RUNNER_TEMP, 'answers');
  const start = JSON.parse(readFileSync(path.join(walk, 'START'), 'utf8'));
  const send = start.day ? async () => {} : sender(env);
  Object.assign(kit.here, { sha: start.app, state: env.LOCAL_STACK_STATE, exchange: `http://127.0.0.1:${STACK_PORTS['test-venue']}` });
  kit.here.rooms = await rooms(env.LOCAL_STACK_STATE, start.app).catch((e) => (console.log(kit.why(e)), {}));
  Object.assign(kit.here, await door(STACK_PORTS, kit.here.rooms, start.phone));
  kit.here.people = await invited(path.join(env.RUNNER_TEMP, 'beta'));
  await pretendTelegram(Number(new URL(kit.TELEGRAM).port));
  const wallets = new Set();
  const answer = async (name, work) => {
    const dir = path.join(root, name);
    mkdirSync(dir, { recursive: true });
    kit.here.out = dir;
    const began = Date.now();
    const ran = performance.now();
    const { print, said } = kit.teller(wallets);
    const ok = await work(print);
    strays(began, dir);
    writeFileSync(path.join(dir, 'answer.json'), JSON.stringify({ ok, seconds: (performance.now() - ran) / 1000, said: said() }));
    console.log(`${name}: ${ok ? 'done' : 'failed'} in ${Math.round((performance.now() - ran) / 1000)} s`);
    await send(name, dir);
    rmSync(dir, { recursive: true, force: true });
    return ok;
  };

  let who = kit.freshTester();
  const opened = {};
  const open = async (size = 'laptop') => {
    if (opened[size]) return opened[size];
    return (opened[size] = size === 'laptop' ? await kit.openTester({ size }) : await kit.sameAt(size, await open(), who));
  };
  kit.here.open = open;
  const home = async (size = 'laptop') => kit.home(await open(size), who);
  /** The same person at a computer they never used: nothing is there but what follows them. */
  const elsewhere = async (size = 'laptop') => {
    const t = await kit.openTester({ size, shotName: (x) => `elsewhere-${size}-${x}.webp` });
    await kit.signIn(t, who);
    return t;
  };
  let user = null;
  const screens = async (print) => {
    // Every seventh step failed over a name that isn't there, and the next one then only asked for the names.
    const page = kit.usedLast();
    if (page) print(`to press there: ${await kit.within(5000, kit.pressable(page), 'it does not answer').catch(kit.why)}`);
    for (const [size, t] of Object.entries(opened))
      print(`the ${size} screen then: ${await kit.within(30_000, t.snap(`error-${Date.now()}`), 'no picture in 30 s').catch(kit.why)}`);
  };
  const getIn = async () => {
    const t = await open();
    await kit.signUp(t, who);
    user = (await kit.getFunded(t)).address.toLowerCase();
    wallets.add(user);
    if (!start.untouched) {
      await kit.allowTrading(t);
      await home();
    }
    return Number((await kit.venueMoney(user)) / 10n ** 14n) / 1e4;
  };
  // Takes 11 to 14 seconds. Once in 40 it hung, and once the real exchange refused some of our questions, so that the practice exchange had no
  // markets for its first 80 seconds. Somebody new then tries once more, with more time, and the agent reads what stopped the first.
  let phone = null;
  const ready = await answer('ready', async (print) => {
    if (start.phone) {
      const say = (line) => (console.log(line), print(line));
      try {
        phone = await (await import('./phone/index.mjs')).phoneOf(start.phone, { say });
        await phone.go('/');
        print(phone.snap('ready'));
        return true;
      } catch (e) {
        print(`ERROR ${String(e?.stack ?? e).slice(0, 1500)}`);
        // With a phone in hand the next step can look at what stopped it.
        return Boolean(phone);
      }
    }
    for (const last of [false, true]) {
      let timer;
      const most = last ? AGAIN_S : IN_S;
      const late = new Promise((_, no) => (timer = setTimeout(() => no(Error(`not in after ${most} s`)), most * 1000)));
      try {
        print(await Promise.race([getIn(), late]));
        return true;
      } catch (e) {
        print(`ERROR ${String(e?.message ?? e).slice(0, 1200)}`);
        await screens(print);
        if (last) return false;
        for (const [size, t] of Object.entries(opened)) {
          delete opened[size];
          await t.ctx.close().catch(() => {});
        }
        who = kit.freshTester();
      } finally {
        clearTimeout(timer);
      }
    }
  });
  if (start.day)
    return (process.exitCode = (await walkDay(
      start,
      ready && { home, elsewhere, user: () => user, who },
      path.join(env.RUNNER_TEMP, 'day'),
    ))
      ? 0
      : 1);
  if (!ready) return (process.exitCode = 1);
  if (!start.first) await kit.within(20_000, kit.rest(), 'late').catch(() => {});

  const Step = stand.constructor;
  const step = (code) => async (print) => {
    let timer;
    const late = new Promise((_, no) => (timer = setTimeout(() => no(Error(`step exceeded ${STEP_MIN} min`)), STEP_MIN * 60_000)));
    try {
      await kit.within(20_000, kit.wake(), 'the browser did not wake up');
      const t = phone ?? (await open());
      const run = new Step('t', 'page', 'user', 'open', 'home', 'kit', 'print', `{ ${code}\n}`);
      const said = await Promise.race([run(t, t.page, user, open, home, kit, print), late]);
      if (said !== undefined) print(said);
      if (kit.wrong.length) throw kit.wrong.shift();
      return true;
    } catch (e) {
      print(`ERROR ${String(e?.message ?? e).slice(0, 1200)}`);
      // Often the reason for the first.
      for (const one of kit.wrong.splice(0)) if (one !== e) print(`ERROR ${one.message}`);
      if (phone)
        try {
          print(
            `the phone then: ${phone.snap(`error-${Date.now()}`)}; to press there: ${await kit.within(8000, phone.names(), 'no answer')}`,
          );
        } catch (e2) {
          print(`and no picture of the phone: ${kit.why(e2)}`);
        }
      else await screens(print);
      return false;
    } finally {
      clearTimeout(timer);
      // Until the next step comes, half a minute on average, nobody looks.
      await kit
        .within(20_000, kit.rest(), 'it did not lie down')
        .catch((e) => console.log(`the browser goes on between two steps: ${kit.why(e)}`));
    }
  };
  const git = (...args) => sh('git', ['-C', walk, ...args]);
  const url = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}.git`;
  let at = env.GITHUB_SHA;
  // By a clock that no step can move.
  let last = performance.now();
  const take = async (sha) => {
    await answer(sha.slice(0, 12), step(git('show', `${sha}:STEP`)));
    last = performance.now();
  };
  if (start.first) await take(at);
  while (performance.now() - last < IDLE_MIN * 60_000) {
    let tip = at;
    try {
      tip = git('ls-remote', url, env.GITHUB_REF).split('\t')[0] || at;
      if (tip !== at) {
        git('fetch', '-q', '--depth=30', url, env.GITHUB_REF);
        for (const sha of git('rev-list', '--reverse', `${at}..FETCH_HEAD`).split('\n').filter(Boolean)) {
          at = sha;
          await take(sha);
        }
      }
    } catch (e) {
      console.log(`looking for the next step: ${kit.why(e)}`);
    }
    await kit.wait(performance.now() - last < 120_000 ? 250 : 1500);
  }
  console.log(`closed after ${IDLE_MIN} min without a step`);
}

process.on('unhandledRejection', (e) => console.log(`a step left something unanswered: ${kit.why(e)}`));
if (process.argv[2] === 'settings') await settings();
else {
  process.chdir(process.env.GITHUB_WORKSPACE);
  await stand().catch((e) => {
    console.log(kit.why(e));
    process.exitCode = 1;
  });
  process.exit();
}
