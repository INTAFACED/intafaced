/**
 * Two made-up founders with keys of this minute follow the steps one by one: node walk.mjs <whole|answers|breaks>.
 * HOW=docker runs the built image with the page's own commands; HOW=plain runs the same programs without it, for trying this file itself.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const REPO = process.env.REPO ?? '/app';
const DOCKER = process.env.HOW === 'docker';
const LOCK = process.env.LOCK_DIR ?? '/srv/lock';
const COMMIT = process.env.COMMIT;
const need = createRequire(path.join(REPO, 'packages/venue-hyperliquid/package.json'));
const from = (name) => import(pathToFileURL(need.resolve(name)).href);
const { generatePrivateKey, privateKeyToAccount } = await from('viem/accounts');
const { releaseText } = await import(pathToFileURL(path.join(REPO, 'packages/real-money-lock/dist/release.js')).href);
const { parseAmount } = await from('@intafaced/ledger-client/money');

const began = Date.now();
const say = (line) => console.log(`${String(((Date.now() - began) / 1000).toFixed(1)).padStart(6)}s  ${line}`);
const far = async (name, body = {}) =>
  await (await fetch(`http://127.0.0.1:9100/${name}`, { method: 'POST', body: JSON.stringify(body) })).json();
const made = () => privateKeyToAccount(generatePrivateKey());
const founders = [made(), made()];
const fee = made().address;
const found = [];
const check = (what, ok, more = '') => {
  found.push({ what, ok: Boolean(ok) });
  say(`${ok ? '  ✓' : '  ✗ NOT SO:'} ${what}${ok || more === '' ? '' : ` — ${more}`}`);
};

// ---- a wallet in a browser ----
/** What a wallet does when it is asked. `chain`: it signs typed data only for the network it stands on, as MetaMask does. */
function walletOf(key, { loses = [], refuses = [], stopsAt = null } = {}) {
  let chain = 1;
  const seen = [];
  const request = async ({ method, params = [] }) => {
    if (method === 'eth_requestAccounts') return [key.address];
    if (method === 'wallet_switchEthereumChain') return ((chain = Number(params[0].chainId)), null);
    seen.push(method);
    // The person looks at it and presses nothing.
    if (stopsAt === 'fee' && String(params[1]).includes('ApproveBuilderFee')) return await new Promise(() => {});
    if (refuses[0] === method) throw (refuses.shift(), new Error('User rejected the request.'));
    let result;
    if (method === 'personal_sign') result = await key.signMessage({ message: { raw: params[0] } });
    else if (method === 'eth_signTypedData_v4') {
      const typed = JSON.parse(params[1]);
      if (Number(typed.domain.chainId) !== chain)
        throw new Error(`Provided chainId "${typed.domain.chainId}" must match the active chainId "${chain}"`);
      delete typed.types.EIP712Domain;
      result = await key.signTypedData(typed);
    } else if (method === 'eth_sendTransaction') result = await far('transact', params[0]);
    else throw new Error(`unknown: ${method}`);
    if (loses[0] === method) throw (loses.shift(), new Error('The wallet went away.'));
    return result;
  };
  return { request, seen };
}
/** The window on a founder's own computer: `ssh -L`, here under other numbers because it is the same machine. */
const tunnel = {
  child: null,
  async up() {
    if (!process.env.TUNNEL) return;
    this.child = spawn('ssh', ['-N', '-L', '4620:127.0.0.1:4610', '-L', '4621:127.0.0.1:4611', 'localhost'], { stdio: 'inherit' });
    await wait(2_000);
  },
  down() {
    this.child?.kill('SIGKILL');
  },
};
const through_ = (url) => (process.env.TUNNEL ? url.replace(':4610/', ':4620/').replace(':4611/', ':4621/') : url);
let chromium = null;
/** Opens the page and presses what it shows. In the built image a real browser, otherwise the same talk by hand. */
async function open(url, wallet) {
  if (!DOCKER) {
    let on = true;
    (async () => {
      let last = 0;
      await fetch(url);
      const { owner } = await (await fetch(`${url}/ask`)).json();
      while (on) {
        const { ask } = await (await fetch(`${url}/ask`)).json().catch(() => ({ ask: null }));
        if (!ask || ask.id <= last) {
          await wait(300);
          continue;
        }
        try {
          const [a] = await wallet.request({ method: 'eth_requestAccounts' });
          if (a.toLowerCase() !== owner) throw new Error('another account');
          if (ask.chainId)
            await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${ask.chainId.toString(16)}` }] });
          const result = await wallet.request({ method: ask.method, params: ask.params });
          if (!on) return;
          last = ask.id;
          await fetch(`${url}/answer`, { method: 'POST', body: JSON.stringify({ id: ask.id, result }) });
        } catch {
          await wait(500);
        }
      }
    })().catch(() => {});
    return { close: async () => void (on = false), text: async () => '' };
  }
  chromium ??= await (
    await import(pathToFileURL(createRequire(path.join(REPO, 'apps/customer/package.json')).resolve('@playwright/test')).href)
  ).default.chromium.launch({ channel: 'chrome' });
  const context = await chromium.newContext({ viewport: { width: 1100, height: 700 } });
  await context.exposeFunction(
    'walletAsks',
    async (q) =>
      await wallet.request(q).then(
        (ok) => ({ ok }),
        (e) => ({ no: e.message }),
      ),
  );
  await context.addInitScript(() => {
    window.ethereum = {
      request: async (q) => {
        const r = await window.walletAsks(q);
        if ('no' in r) throw new Error(r.no);
        return r.ok;
      },
    };
  });
  const page = await context.newPage();
  // A command that refuses at once has ended, and its page with it.
  const there = await page.goto(through_(url)).then(
    () => true,
    (e) => (say(`      page: ${e.message.split('\n')[0]}`), false),
  );
  let on = true;
  let last = '';
  (async () => {
    while (on && there) {
      const button = page.locator('#go:visible');
      if (await button.count()) {
        const words = `${await page.locator('#words').textContent()} [${await button.textContent()}]`;
        if (words !== last) say(`      page: ${(last = words)}`);
        if (process.env.PICTURES) await page.screenshot({ path: path.join(process.env.PICTURES, `${Date.now()}.png`) });
        await button.click({ timeout: 2_000 }).catch(() => {});
      }
      await wait(250);
    }
  })().catch(() => {});
  return {
    close: async () => {
      on = false;
      await context.close();
    },
    text: () => page.locator('body').innerText(),
    reload: async () => void (await page.reload()),
  };
}

// ---- the commands ----
const ENV = (named) => ({
  APP_ENV: 'prod',
  HL_NETWORK: 'mainnet',
  REAL_MONEY_FOUNDERS: `${founders[0].address},${founders[1].address}`,
  REAL_MONEY_RELEASE_FILE: DOCKER ? '/run/real-money/release.json' : `${LOCK}/release.json`,
  REAL_MONEY_TALLY_FILE: DOCKER ? '/app/.data/real-money.sqlite' : `/tmp/tally-${named}.sqlite`,
});
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sh = (line) => execFileSync('sh', ['-c', line], { encoding: 'utf8' });
const venue = {
  child: null,
  out: '',
  named: '',
  start(named, extra = {}) {
    this.named = named;
    const env = { ...ENV(named), ...extra };
    if (DOCKER)
      docker(
        'run',
        '-d',
        '--name',
        'venue',
        '--network',
        'host',
        '-v',
        `${LOCK}:/run/real-money:ro`,
        '-v',
        `${named}:/app/.data`,
        ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        'intafaced:live',
        'node',
        'packages/venue-hyperliquid/dist/serve.js',
      );
    else this.spawn(env);
  },
  spawn(env) {
    this.env = env;
    this.out = '';
    this.child = spawn('node', ['packages/venue-hyperliquid/dist/serve.js'], { cwd: REPO, env: { ...process.env, ...env } });
    for (const s of [this.child.stdout, this.child.stderr]) s.on('data', (d) => (this.out += d));
  },
  logs() {
    return DOCKER ? execFileSync('sh', ['-c', 'docker logs venue 2>&1'], { encoding: 'utf8' }) : this.out;
  },
  async says() {
    for (let i = 0; i < 60; i += 1) {
      const line = this.logs()
        .split('\n')
        .filter((l) => /venue\.(listening|refused)/.test(l))
        .at(-1);
      if (line) return line;
      await wait(250);
    }
    return this.logs().slice(-300);
  },
  /** The power goes. */
  kill() {
    if (DOCKER) docker('kill', 'venue');
    else this.child.kill('SIGKILL');
  },
  again() {
    if (DOCKER) docker('start', 'venue');
    else this.spawn(this.env);
  },
  gone() {
    if (DOCKER) execFileSync('sh', ['-c', 'docker rm -f venue >/dev/null 2>&1 || true']);
    else this.child?.kill('SIGKILL');
  },
};
const RPC = ['--rpc', 'https://arb1.arbitrum.io/rpc'];
const PLAN = ['--usd', '30', '--deposit', '50', '--withdraw', '20', ...RPC];
const SMALL = ['--usd', '30', ...RPC];
/** Another trade under the same lock, which nobody gets. */
const OTHER = ['--usd', '25', ...RPC];
const OVER =
  /the order of this lock went out before, and there is no second one\. Look at Positions at the exchange now, and close there what is open\. Then shut the lock: a new try is another day/;
/** One run of the trade command; `held` stops opening the page by itself. */
function trade(account, args, { withFee = true } = {}) {
  const all = ['packages/venue-hyperliquid/dist/first-trade/run.js', '--account', account.address, ...args];
  const env = withFee ? { TRADE_USER_VENUE_BUILDER_ADDRESS: fee, TRADE_USER_VENUE_BUILDER_FEE_BPS: '2.5' } : {};
  const e = Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  if (DOCKER) {
    sh('docker rm -f trade >/dev/null 2>&1 || true');
    docker('run', '-d', '--name', 'trade', '--network', 'host', ...e, 'intafaced:live', 'node', ...all);
  }
  const child = DOCKER
    ? spawn('docker', ['logs', '-f', 'trade'])
    : spawn('node', all, { cwd: REPO, env: { ...process.env, ...env }, detached: true });
  const it = { child, out: '', ended: null, url: null };
  for (const s of [child.stdout, child.stderr])
    s.on('data', (d) => {
      const text = String(d).replaceAll('\r', '');
      it.out += text;
      for (const line of text.split('\n').filter(Boolean)) say(`   | ${line}`);
      it.url ??= /http:\/\/127\.0\.0\.1:4610\/[0-9a-f]{32}/.exec(it.out)?.[0] ?? null;
    });
  it.ended = DOCKER
    ? new Promise((done, no) => execFile('docker', ['wait', 'trade'], (e, text) => (e ? no(e) : setTimeout(done, 500, Number(text)))))
    : new Promise((done) => child.once('exit', (code) => done(code)));
  it.ended.catch(() => {});
  it.page = async () => {
    for (let i = 0; i < 240 && !it.url && child.exitCode === null; i += 1) await wait(100);
    return it.url;
  };
  return it;
}
const until = async (look, seconds = 90) => {
  for (let i = 0; i < seconds * 5; i += 1) {
    if (await look()) return true;
    await wait(200);
  }
  return false;
};
/** The two sign by hand what the sign command writes: for the cases after the first. */
async function release(
  accounts,
  { commit = COMMIT, ends = new Date(Date.now() + 86_400_000), by = founders, largest = '32', day = '32', second = null } = {},
) {
  const text = (c) =>
    releaseText({
      commit: c,
      network: 'mainnet',
      allows: ['trade'],
      accounts: accounts.map((a) => a.address.toLowerCase()),
      largest: parseAmount(largest),
      largestPerDay: parseAmount(day),
      endsAt: new Date(Math.floor(ends.getTime() / 1000) * 1000),
    });
  const signatures = [await by[0].signMessage({ message: text(commit) }), await by[1].signMessage({ message: text(second ?? commit) })];
  fs.writeFileSync(`${LOCK}/release.json.new`, JSON.stringify({ text: text(commit), signatures }));
  fs.renameSync(`${LOCK}/release.json.new`, `${LOCK}/release.json`);
}
/** A day goes by for the count. Only the rehearsal writes in it: nobody can turn the clock of these machines. */
const aged = () => {
  const ages = (at) => `new (require('node:sqlite').DatabaseSync)('${at}').exec('UPDATE taken SET at_ms = at_ms - 90000000')`;
  if (DOCKER) docker('run', '--rm', '-v', `${venue.named}:/d`, 'intafaced:live', 'node', '-e', ages('/d/real-money.sqlite'));
  else execFileSync('node', ['-e', ages(`/tmp/tally-${venue.named}.sqlite`)]);
};
const shut = () => fs.rmSync(`${LOCK}/release.json`, { force: true });
const state = (who) => far('state', { owner: who.address });
/** Whatever went wrong: nothing went out twice. */
async function once(who, names = 1) {
  const { acted } = await state(who);
  const orders = acted.filter((a) => a.what === 'order');
  const ids = orders.flatMap((a) => a.orders.map((o) => o.id));
  const done = (what) => acted.filter((a) => a.what === what && a.done).length;
  check('no order went out twice', new Set(ids).size === ids.length, ids.join(' '));
  check('at most one order for each name opened anything', orders.filter((a) => a.orders.some((o) => !o.closes)).length <= names);
  check('at most one deposit and one way out were done', done('deposit') <= 1 && done('sendToEvmWithData') + done('withdraw3') <= 1);
}
const flat = async (who) => {
  const { account } = await state(who);
  check(
    'nothing is open and no order waits',
    Object.keys(account.positions).length === 0 && account.resting.length === 0,
    JSON.stringify(account),
  );
};
let n = 0;
/** One case: a wallet of its own, a release of its own, a count of its own. */
async function scene(title, go, { usdc = '60', inside = '100', lock = {}, start = true, names = 1 } = {}) {
  if (process.env.ONLY && !title.includes(process.env.ONLY)) return;
  say('');
  say(`=== ${title}`);
  venue.gone();
  if (DOCKER) sh('docker rm -f trade >/dev/null 2>&1 || true');
  await far('reset');
  const who = made();
  await far('wallet', { owner: who.address, usdc });
  if (inside) await far('deposit', { user: who.address, usdc: inside });
  await release([who], lock);
  if (start) {
    venue.start(`money${(n += 1)}`);
    say(`   venue: ${await venue.says()}`);
  }
  try {
    await go(who);
  } catch (error) {
    check(title, false, error.stack);
  }
  await once(who, names);
}
/** From the command to its end, with a page that is always there. */
async function through(who, args, wallet = walletOf(who)) {
  const it = trade(who, args);
  const page = (await it.page()) ? await open(it.url, wallet) : null;
  it.code = await it.ended;
  await page?.close();
  return it;
}

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d+Z/, 'Z');
/** The sign command, in the built image. */
function signIt(address, args) {
  const file = DOCKER ? '/lock/release.json' : `${LOCK}/release.json`;
  const run = ['packages/real-money-lock/dist/sign.js', '--file', file, '--founder', address, ...args];
  const child = DOCKER
    ? spawn('script', ['-qefc', `docker run --rm -it --network host -v ${LOCK}:/lock intafaced:live node ${run.join(' ')}`, '/dev/null'])
    : spawn('node', run, { cwd: REPO });
  const it = { out: '' };
  for (const from of [child.stdout, child.stderr])
    from.on('data', (d) => {
      const text = String(d).replaceAll('\r', '');
      it.out += text;
      say(`   | ${text.trim().replaceAll('\n', '\n            ')}`);
    });
  it.ended = new Promise((d) => child.once('exit', d));
  it.page = async () => {
    await until(() => /in the wallet/.test(it.out) || child.exitCode !== null, 30);
    return /in the wallet/.test(it.out) ? /http:\/\/127\S+/.exec(it.out)[0] : null;
  };
  return it;
}

/** One grey box of the page, pasted by root into a window. */
function box(name) {
  const child = spawn('sudo', ['-i', 'script', '-qefc', `bash ${process.env.BOXES}/${name}.sh`, '/dev/null']);
  const it = { out: '', code: null };
  for (const from of [child.stdout, child.stderr])
    from.on('data', (d) => {
      const text = String(d).replaceAll('\r', '');
      it.out += text;
      say(`   | ${text.trim().replaceAll('\n', '\n            ')}`);
    });
  it.ended = new Promise((d) => child.once('exit', (code) => d((it.code = code))));
  it.page = async () => {
    await until(() => /in the wallet/.test(it.out) || it.code !== null, 60);
    return /in the wallet/.test(it.out) ? /http:\/\/127\S+/.exec(it.out)[0] : null;
  };
  return it;
}

const SETS = {
  /** The page as it is written, box after box, with MetaMask in the hands of one of them. */
  async page() {
    const { metamask } = await import('./mm.mjs');
    const { default: pw } = await import(
      pathToFileURL(createRequire(path.join(REPO, 'apps/customer/package.json')).resolve('@playwright/test')).href
    );
    const shown = [];
    const mm = await metamask({
      chromium: pw.chromium,
      extension: process.env.METAMASK,
      pictures: process.env.PICTURES,
      say: (line) => (shown.push(line), say(line)),
    });
    await far('reset');
    const who = { address: await mm.address('http://127.0.0.1:9100/blank') };
    await far('wallet', { owner: who.address, usdc: '60' });
    say('=== 2. the values');
    const values = fs
      .readFileSync(`${process.env.BOXES}/values.sh`, 'utf8')
      .replace(/^COMMIT=.*$/m, `COMMIT=${COMMIT}`)
      .replace(/^NINO=.*$/m, `NINO=${who.address}`)
      .replace(/^PHANTOM=.*$/m, `PHANTOM=${founders[1].address}`)
      .replace(/^ACCOUNT=.*$/m, `ACCOUNT=${who.address}`);
    fs.writeFileSync(`${process.env.BOXES}/values-filled.sh`, values);
    const told = box('values-filled');
    await told.ended;
    check(
      'the four values come back',
      [COMMIT, founders[1].address, who.address].every((v) => told.out.includes(v)),
      told.out,
    );
    say('=== 4. both sign');
    const one = box('sign-first');
    const first = await mm.open(through_(await one.page()));
    await one.ended;
    await first.close();
    check('signed once', one.code === 0 && /signed once/.test(one.out), one.out);
    const two = box('sign-second');
    const second = await open(await two.page(), walletOf(founders[1]));
    await two.ended;
    await second.close();
    check('both have signed', two.code === 0 && /both have signed/.test(two.out), two.out);
    say('=== 5. the clock, and start');
    const clock = box('clock');
    await clock.ended;
    check('the clock is set by itself', /System clock synchronized: yes/.test(clock.out), clock.out);
    const start = box('start');
    await start.ended;
    check('it says venue.listening', /venue\.listening/.test(start.out), start.out);
    say('=== 6. trade');
    const it = box('trade');
    const page = await mm.open(through_(await it.page()));
    await Promise.race([it.ended, wait(600_000)]);
    await page.close();
    check('the last line is the one the page names', /done: every amount above is what the exchange says/.test(it.out));
    for (const words of ['deposited 50 USDC', '49.8', 'bought, with a stop at', 'sold half', 'sold the rest', 'no position left'])
      check(`it said "${words}"`, it.out.includes(words));
    const wallet = shown.filter((l) => l.includes('MetaMask: '));
    for (const [what, words] of [
      ['what is signed first allows trading alone', /Allows: trade /],
      ['it holds 32 and 32, and ends', /Largest single amount: 32 USD.*Largest total in 24 hours: 32 USD.*Ends: 20/],
      ['the permission names USDC, Circle and 50', /Interacting with 0xaf88…32268e5831 .*To: 0xA95d9\.\.\.E4fcE Value: 50000000 /],
      ['the payment goes to Circle', /Transaction request.*Interacting with 0xA95d…f3c08E4fcE/],
      ['the key is named first-trade', /ApproveAgent.*AgentName: first-trade valid_until/],
      ['its end has no address', /AgentAddress: 0x00000\.\.\.00000 AgentName: first-trade Nonce/],
      ['the way out names the own wallet in full', new RegExp(`Amount: 20 .*DestinationRecipient: ${who.address.toLowerCase()} `)],
    ])
      check(
        `MetaMask shows it: ${what}`,
        wallet.some((l) => words.test(l)),
      );
    check('the wallet was asked five times', it.out.split('>>  in the wallet: ').length - 1 === 5);
    await flat(who);
    await once(who);
    const twice = box('trade');
    await wait(3_000);
    check('pasted once more it starts nothing', /already in use/.test(twice.out), twice.out.slice(0, 300));
    await twice.ended;
    await once(who);
    say('=== 7. shut');
    const shutting = box('shut');
    await shutting.ended;
    check('everything once more, and nothing runs', /done: every amount/.test(shutting.out) && docker('ps', '-aq') === '');
    check('the lock is gone', !fs.existsSync(`${LOCK}/release.json`));
    await mm.close();
  },
  /** The same page with the wallet people really have. */
  async metamask() {
    const { metamask } = await import('./mm.mjs');
    const { default: pw } = await import(
      pathToFileURL(process.env.PLAYWRIGHT ?? createRequire(path.join(REPO, 'apps/customer/package.json')).resolve('@playwright/test')).href
    );
    const mm = await metamask({ chromium: pw.chromium, extension: process.env.METAMASK, pictures: process.env.PICTURES, say });
    await far('reset');
    const address = await mm.address('http://127.0.0.1:9100/blank');
    const who = { address };
    founders[0] = { address };
    await far('wallet', { owner: address, usdc: '60' });
    shut();
    say('=== the release, signed in MetaMask');
    const signing = signIt(address, [
      '--commit',
      COMMIT,
      '--accounts',
      address,
      '--allows',
      'trade',
      '--largest',
      '32',
      '--day',
      '32',
      '--ends',
      tomorrow(),
    ]);
    const sheet = await mm.open(through_(await signing.page()));
    check('signed', (await signing.ended) === 0 && /signed once/.test(signing.out), signing.out);
    await sheet.close();
    const held = JSON.parse(fs.readFileSync(`${LOCK}/release.json`, 'utf8'));
    held.signatures.push(await founders[1].signMessage({ message: held.text }));
    fs.writeFileSync(`${LOCK}/release.json.new`, JSON.stringify(held));
    fs.renameSync(`${LOCK}/release.json.new`, `${LOCK}/release.json`);
    venue.start('money9');
    check('the venue starts on it', /venue\.listening/.test(await venue.says()), venue.logs());
    say('=== the trade, with MetaMask');
    const it = trade(who, PLAN);
    const page = await mm.open(through_(await it.page()));
    const code = await Promise.race([it.ended, wait(300_000, 'five minutes')]);
    check('the trade ended well', code === 0 && /done: every amount above/.test(it.out), `code ${code}`);
    await page.close();
    await flat(who);
    await once(who);
    await mm.close();
  },
  async whole() {
    const who = made();
    say('=== the page, from signing to shutting the lock');
    await far('reset');
    await far('wallet', { owner: who.address, usdc: '60' });
    shut();
    const sign = async (key, args) => {
      const it = signIt(key.address, args);
      const url = await it.page();
      const page = url ? await open(url, walletOf(key)) : null;
      const code = await it.ended;
      await page?.close();
      return { code, out: it.out };
    };
    const ends = tomorrow();
    const first = await sign(founders[0], [
      '--commit',
      COMMIT,
      '--accounts',
      who.address,
      '--allows',
      'trade',
      '--largest',
      '32',
      '--day',
      '32',
      '--ends',
      ends,
    ]);
    check('the first founder signed', /signed once/.test(first.out), first.out);
    venue.start('money0');
    check('with one signature it refuses', /refused.*two signatures/.test(await venue.says()), venue.logs());
    venue.gone();
    const own = await sign(founders[1], [
      '--commit',
      'f'.repeat(40),
      '--accounts',
      who.address,
      '--allows',
      'trade',
      '--largest',
      '32',
      '--day',
      '32',
      '--ends',
      ends,
    ]);
    check("the second founder can't write another one over it", own.code === 1 && /is there already/.test(own.out), own.out);
    const wrong = await sign(founders[0], []);
    check('the first one signing twice is refused', wrong.code === 1 && /signed it already/.test(wrong.out), wrong.out);
    const other = await sign(founders[1], []);
    check('the second founder signed the same file', /both have signed/.test(other.out), other.out);
    venue.start('money');
    say(`   venue: ${await venue.says()}`);
    check('the venue starts on the release of both', /venue\.listening/.test(venue.logs()), venue.logs());
    const it = await through(who, PLAN);
    check('the trade ended well', it.code === 0 && /done: every amount above/.test(it.out), `code ${it.code}`);
    for (const words of [
      'arrived in',
      'our fee is 2.5 bps',
      'the stop covers',
      'the stop still stands',
      'no position left',
      'the balance, to the last digit',
      'the trading key is ended',
      'arrived in the wallet',
    ])
      check(`it said "${words}"`, it.out.includes(words));
    await flat(who);
    const s = await state(who);
    say(`   wallet ${s.wallet} USDC, account ${s.account.value} USDC; asked: ${JSON.stringify(s.asked)}`);
    await once(who);
    say('--- the same command once more');
    const again = await through(who, PLAN);
    check('it stops before the wallet is asked', OVER.test(again.out) && !/in the wallet|nothing was bought/.test(again.out), again.out);
    await once(who);
    say('--- another trade under the same lock: a smaller one, one with a name, and one with money beside it');
    const more = await through(who, OTHER);
    check('a smaller one is not let through', more.code === 1 && OVER.test(more.out), more.out);
    const named = await through(who, ['--name', 'second', ...OTHER]);
    check('a name is refused', named.code === 1 && /--name is not taken here: the lock names its one trade/.test(named.out), named.out);
    const paying = await through(who, [...OTHER, '--deposit', '10']);
    check('nothing is paid in for it either', paying.code === 1 && OVER.test(paying.out) && !/in the wallet/.test(paying.out), paying.out);
    say('--- both sign another text on the same day, with the count as it is');
    await release([who], { ends: new Date(Date.now() + 80_000_000) });
    const signed = await through(who, OTHER);
    check('the count of the day lets nothing more through', signed.code === 1 && /24 hours/.test(signed.out), signed.out);
    await once(who);
    await flat(who);
    say('--- the lock is shut: rm release.json');
    shut();
    const closed = await through(who, OTHER);
    check('nothing opens any more', /the lock is shut: refused: there is no release/.test(closed.out));
    await once(who);
    venue.gone();
  },
  async answers() {
    const aim = (what, fault) => far('aim', { what, fault });
    await scene('the answer to the order is lost, and the exchange has it', async (who) => {
      await aim('entry', 'lost answer');
      const it = await through(who, SMALL);
      check('it said so, sent nothing again and went on to the end', it.code === 0 && /no clear answer/.test(it.out));
      await flat(who);
    });
    await scene(
      'the order never arrives',
      async (who) => {
        await aim('entry', 'lost');
        const it = await through(who, SMALL);
        check(
          'it waited until it could no longer fill, and said that nothing is open',
          it.code === 1 && /nothing is open any more/.test(it.out),
        );
        check(
          'it says that this was it for today, and never that it bought or that nothing was bought',
          /the order went out, and there is no second one\. Look at Positions.*Then shut the lock: a new try is another day/.test(it.out) &&
            !/\| bought|nothing was bought/.test(it.out) &&
            !/^bought/m.test(it.out),
          it.out,
        );
        await flat(who);
        for (const args of [SMALL, OTHER]) {
          const same = await through(who, args);
          check(
            'no second try under this lock, and the wallet is not asked',
            OVER.test(same.out) && !/in the wallet/.test(same.out),
            same.out,
          );
        }
        say('--- the next day, with a new text signed by both');
        await release([who], { ends: new Date(Date.now() + 90_000_000) });
        const early = await through(who, SMALL);
        check('on the same day the count still holds', early.code === 1 && /24 hours/.test(early.out), early.out);
        aged();
        await release([who], { ends: new Date(Date.now() + 91_000_000) });
        const next = await through(who, SMALL);
        check('24 hours later the new lock trades once', next.code === 0, next.out);
        await flat(who);
      },
      { names: 2 },
    );
    for (const fault of ['lost answer', 'lost'])
      await scene(`the power goes with the order on its way (${fault === 'lost' ? 'it never arrived' : 'it has bought'})`, async (who) => {
        if (fault === 'lost') await aim('entry', fault);
        await far('mute', { on: true });
        const it = trade(who, SMALL);
        const page = await open(await it.page(), walletOf(who));
        check('the order went out', await until(async () => (await state(who)).acted.some((a) => a.what === 'order'), 60));
        venue.kill();
        if (DOCKER) sh('docker kill trade');
        else it.child.kill('SIGKILL');
        await it.ended.catch(() => {});
        await page.close();
        await far('mute', { on: false });
        check(
          'the window never said that it bought, or that it did not',
          /the order goes out now/.test(it.out) && !/^bought|nothing was bought/m.test(it.out),
        );
        venue.again();
        say(`   venue: ${await venue.says()}`);
        for (const args of [SMALL, OTHER]) {
          const same = await through(who, args);
          check(
            'it says where to look, offers no second one and asks the wallet nothing',
            OVER.test(same.out) && !/another name|in the wallet|nothing was bought/.test(same.out),
            same.out,
          );
        }
        const { positions } = (await state(who)).account;
        check(
          'the trade is open exactly when it arrived',
          Object.keys(positions).length === (fault === 'lost' ? 0 : 1),
          JSON.stringify(positions),
        );
        if (fault !== 'lost') {
          await far('hand', { user: who.address.toLowerCase(), coin: 'BTC', size: `-${Object.values(positions)[0].size}` });
          await wait(3_000);
          const { account } = await state(who);
          check(
            'after Close at the exchange nothing is open, and only the stop may wait for Cancel',
            Object.keys(account.positions).length === 0 && account.resting.every((o) => o.isStop && o.reduceOnly),
            JSON.stringify(account),
          );
        } else await flat(who);
      });
    for (const [off, words] of [
      [60_000, 'behind'],
      [-60_000, 'ahead of'],
    ])
      await scene(
        `this computer's clock is a minute ${words} the exchange's`,
        async (who) => {
          await far('clock', { ms: off });
          const it = await through(who, PLAN);
          const s = await state(who);
          check(
            'it says so in a plain sentence, and nothing is signed, paid or sent',
            it.code === 1 &&
              new RegExp(`this computer's clock is \\d+ seconds ${words} the exchange's\\. Nothing was sent\\. Put the clock right`).test(
                it.out,
              ) &&
              /nothing was bought: the order never went out/.test(it.out) &&
              !/in the wallet/.test(it.out) &&
              s.acted.length === 0 &&
              Number(s.wallet) === 60,
            it.out,
          );
          await far('clock', { ms: 0 });
          const right = await through(who, PLAN);
          check('with the clock right the same command goes to the end', right.code === 0, right.out);
          await flat(who);
        },
        { inside: null },
      );
    await scene('the answer to selling half is lost', async (who) => {
      await aim('close', 'lost answer');
      const it = await through(who, SMALL);
      check('it went on to the end', it.code === 0 && /no clear answer/.test(it.out));
      await flat(who);
    });
    await scene('selling half never arrives', async (who) => {
      await aim('close', 'lost');
      const it = await through(who, SMALL);
      check('it closed what was open', it.code === 1 && /closing it/.test(it.out) && /nothing is open any more/.test(it.out));
      await flat(who);
    });
    await scene('the answer to taking money out is lost', async (who) => {
      await far('deaf', { what: 'sendToEvmWithData', times: 1 });
      const it = await through(who, [...SMALL, '--withdraw', '20']);
      check('it found the money in the wallet and ended well', it.code === 0 && /no clear answer/.test(it.out));
    });
    await scene(
      'the wallet sends the deposit and its answer is lost',
      async (who) => {
        const it = trade(who, PLAN);
        const wallet = walletOf(who, { loses: ['eth_sendTransaction'] });
        const page = await open(await it.page(), wallet);
        it.code = await it.ended;
        await page.close();
        const s = await state(who);
        say(`   exit ${it.code}; deposits: ${JSON.stringify(s.acted.filter((a) => a.what === 'deposit'))}; wallet ${s.wallet}`);
        check('the wallet paid once', s.acted.filter((a) => a.what === 'deposit' && a.done).length === 1);
      },
      { inside: null },
    );
    await scene(
      'it is ended after the money came in, and the same command is given again',
      async (who) => {
        const it = trade(who, PLAN);
        const page = await open(await it.page(), walletOf(who, { stopsAt: 'fee' }));
        check('the money came in', await until(() => /our fee of at most/.test(it.out), 90));
        if (DOCKER) sh('docker rm -f trade');
        else it.child.kill('SIGKILL');
        await it.ended.catch(() => {});
        await page.close();
        const same = await through(who, PLAN);
        say(`   with --deposit it says: ${same.out.trim().split('\n').at(-1)}`);
        const s = await state(who);
        check('nothing was paid in twice', s.acted.filter((a) => a.what === 'deposit' && a.done).length === 1 && same.code === 1, same.out);
        const rest = await through(who, [...SMALL, '--withdraw', '20']);
        check('without --deposit it goes on to the end', rest.code === 0, rest.out);
        await flat(who);
      },
      { inside: null },
    );
    await scene('a no in the wallet, and then a yes', async (who) => {
      const it = await through(who, SMALL, walletOf(who, { refuses: ['eth_signTypedData_v4'] }));
      check('it asks again and goes on', it.code === 0);
      await flat(who);
    });
  },
  async breaks() {
    /** The trade is open with its stop, and stands there until `far('go')`. */
    const bought = async (who) => {
      const ok = await until(async () => (await state(who)).held > 0);
      const { account } = await state(who);
      check('the trade is open and its stop stands', ok && Object.keys(account.positions).length === 1 && account.resting.length > 0);
    };
    await scene('the computer restarts with the trade open', async (who) => {
      await far('hold');
      const it = trade(who, SMALL);
      const page = await open(await it.page(), walletOf(who));
      await bought(who);
      venue.kill();
      if (DOCKER) sh('docker kill trade; sudo systemctl restart docker');
      else it.child.kill('SIGKILL');
      await it.ended.catch(() => {});
      await page.close();
      await far('go');
      if (DOCKER) say(`   after the restart: ${docker('ps', '-a', '--format', '{{.Names}} {{.Status}}').replaceAll('\n', '; ')}`);
      const { account } = await state(who);
      check(
        'the stop stands at the exchange and covers what is open',
        account.resting.some((o) => o.reduceOnly) && Object.keys(account.positions).length === 1,
        JSON.stringify(account),
      );
      venue.again();
      say(`   venue: ${await venue.says()}`);
      check('the venue starts again', /venue\.listening/.test(await venue.says()));
      const same = await through(who, SMALL);
      check('the same command looks and stops', OVER.test(same.out), same.out);
      const second = await through(who, OTHER);
      check('another trade touches nothing while it is open', OVER.test(second.out), second.out);
      await far('hand', {
        user: who.address.toLowerCase(),
        coin: 'BTC',
        size: `-${Object.values((await state(who)).account.positions)[0].size}`,
      });
      await wait(3_000);
      say(`   after Close on the exchange's own page this is open: ${JSON.stringify((await state(who)).account.positions)}`);
      say(`   and these orders still wait: ${JSON.stringify((await state(who)).account.resting)}`);
      const third = await through(who, OTHER);
      check('after Close on the exchange its own page it opens nothing either', third.code === 1, third.out);
      say(`   it says: ${third.out.trim().split('\n').at(-1)}`);
    });
    await scene('the computer restarts after the lock was shut', async () => {
      shut();
      venue.kill();
      venue.again();
      await wait(2_000);
      say(`   venue: ${await venue.says()}`);
      check(
        "it refuses to start, so the way out is the exchange's own page",
        /venue\.refused/.test(
          venue
            .logs()
            .split('\n')
            .filter((l) => /venue\./.test(l))
            .at(-1),
        ),
      );
    });
    await scene('the page is closed in the middle and opened again', async (who) => {
      const it = trade(who, SMALL);
      const url = await it.page();
      const page = await open(url, { request: async () => await new Promise(() => {}) });
      await wait(3_000);
      await page.close();
      const back = await open(url, walletOf(who));
      it.code = await it.ended;
      await back.close();
      check('the same address goes on where it was', it.code === 0);
      await flat(who);
    });
    await scene('the connection to the computer breaks with the trade open', async (who) => {
      await far('hold');
      const it = trade(who, [...SMALL, '--withdraw', '20']);
      const page = await open(await it.page(), walletOf(who));
      await bought(who);
      tunnel.down();
      if (DOCKER) it.child.kill('SIGKILL');
      if (DOCKER) await page.close();
      say('   the window is gone');
      await far('go');
      await until(async () => Object.keys((await state(who)).account.positions).length === 0, 60);
      if (!DOCKER) return void (await it.ended, await page.close());
      say('   signed in again, and "docker logs -f trade" once more');
      await tunnel.up();
      const back = spawn('docker', ['logs', '-f', 'trade']);
      let out = '';
      back.stdout.on('data', (d) => (out += d));
      await until(() => /in the wallet: End the trading key/.test(out), 60);
      const url = /http:\/\/127\.0\.0\.1:4610\/[0-9a-f]{32}/.exec(out)?.[0];
      check('it shows everything from the start, and the address of the page', url === it.url);
      const again = await open(url, walletOf(who));
      const code = await it.ended;
      await again.close();
      check('it goes on to the end', code === 0);
    });
    await scene(
      'one of the two signs another commit',
      async (who) => {
        await release([who], { second: 'f'.repeat(40) });
        venue.start('other1');
        const one = await venue.says();
        say(`   venue: ${one}`);
        check("refused: not a founder's signature for this text", /does not belong to a founder/.test(one));
        venue.gone();
        await release([who], { commit: 'f'.repeat(40) });
        venue.start('other2');
        const both = await venue.says();
        say(`   venue: ${both}`);
        check('both on another commit: refused as another build', /another commit/.test(both));
      },
      { start: false },
    );
    await scene(
      'the lock has run out before the start',
      async (who) => {
        const it = await through(who, SMALL);
        check(
          'the command says the lock has ended, before the wallet is asked',
          /the lock is shut: refused: the release has ended/.test(it.out) && !/in the wallet/.test(it.out),
        );
      },
      { lock: { ends: new Date(Date.now() - 60_000) } },
    );
    await scene('the lock runs out with the trade open', async (who) => {
      await far('hold');
      const it = trade(who, [...SMALL, '--withdraw', '20']);
      const page = await open(await it.page(), walletOf(who));
      await bought(who);
      await release([who], { ends: new Date(Date.now() - 1_000) });
      await far('go');
      it.code = await it.ended;
      await page.close();
      check('it still sells, ends the key and takes money out', it.code === 0);
      await flat(who);
    });
    await scene('the lock is shut by hand with the trade open', async (who) => {
      await far('hold');
      const it = trade(who, [...SMALL, '--withdraw', '20']);
      const page = await open(await it.page(), walletOf(who));
      await bought(who);
      shut();
      await far('go');
      it.code = await it.ended;
      await page.close();
      check('it still sells, ends the key and takes money out', it.code === 0);
      await flat(who);
    });
    for (const [by, words] of [
      [1.1, 'ten in a hundred higher'],
      [0.98, 'two in a hundred lower'],
    ])
      await scene(`the price is ${words} right after it bought, and the lock holds 32`, async (who) => {
        await far('moves', { by });
        const it = await through(who, [...SMALL, '--withdraw', '20']);
        check(
          'it sells half, sells the rest, ends the key and takes money out',
          it.code === 0 && /sold the rest/.test(it.out) && /arrived in the wallet/.test(it.out),
          it.out,
        );
        await flat(who);
      });
    await scene('the price falls while the sale is on its way', async (who) => {
      await far('hold');
      const it = trade(who, SMALL);
      const page = await open(await it.page(), walletOf(who));
      await bought(who);
      await far('times', { coin: 'BTC', by: 0.98 });
      await far('go');
      it.code = await it.ended;
      await page.close();
      check(
        'the exchange refuses that sale, and it closes at once what is open',
        it.code === 1 && /closing it[^]*nothing is open any more/.test(it.out),
        it.out,
      );
      await flat(who);
    });
    // Only a real browser shows what the page itself does.
    if (DOCKER)
      for (const how of ['while it waits', 'while the wallet is asked', 'while the wallet is asked, and the page is loaded again'])
        await scene(`the line to the wallet page breaks ${how}`, async (who) => {
          const it = trade(who, [...SMALL, '--withdraw', '20']);
          const wallet = walletOf(who);
          let broke = false;
          const breaks = async () => {
            broke = true;
            tunnel.down();
            say('   the line is down');
          };
          const held = {
            request: async (q) => {
              const answer = await wallet.request(q);
              if (!broke && how !== 'while it waits' && q.method === 'eth_signTypedData_v4') await breaks();
              return answer;
            },
          };
          if (how === 'while it waits') await far('hold');
          const page = await open(await it.page(), held);
          if (how === 'while it waits') {
            await bought(who);
            await breaks();
          }
          await until(() => broke, 60);
          await wait(5_000);
          const words = await page.text();
          say(`      page: ${words.replace(/\s+/g, ' ').slice(0, 400)}`);
          check('the page says that nothing is sent twice', /nothing is sent twice/.test(words), words);
          await tunnel.up();
          say('   the line is up again');
          if (how.includes('loaded again')) await page.reload();
          await far('go');
          it.code = await it.ended;
          await page.close();
          check('it goes on to the end', it.code === 0, it.out);
          check('the wallet was asked once for each of the four steps', wallet.seen.length === 4, wallet.seen.join(' '));
          await flat(who);
        });
    await scene('the exchange shows another figure than ours', async (who) => {
      await far('tamper', { what: 'position', times: 1 });
      const it = await through(who, SMALL);
      check(
        'it stops at that figure and closes what it opened',
        it.code === 1 && /we have .* the exchange says/.test(it.out) && /nothing is open any more/.test(it.out),
      );
      await flat(who);
    });
    await scene(
      'no fee of ours',
      async (who) => {
        const it = trade(who, PLAN, { withFee: false });
        const page = await open(await it.page(), walletOf(who));
        it.code = await it.ended;
        await page.close();
        check('it goes to the end as well', it.code === 0 && /no fee of ours is set/.test(it.out), it.out.trim().split('\n').at(-1));
        await flat(who);
      },
      { inside: null },
    );
    await scene('an order above the limit', async (who) => {
      const it = await through(who, ['--usd', '33', '--rpc', 'https://arb1.arbitrum.io/rpc']);
      check('refused before it goes out', /above the largest single amount/.test(it.out));
      await flat(who);
    });
  },
};
fs.mkdirSync(LOCK, { recursive: true });
await until(
  () =>
    far('reset').then(
      () => true,
      () => false,
    ),
  60,
);
await far('deposit', { user: fee, usdc: '150' });
await tunnel.up();
await SETS[process.argv[2]]();
tunnel.down();
await chromium?.close();
venue.gone();
const bad = found.filter((f) => !f.ok);
say('');
say(`${found.length - bad.length} of ${found.length} hold${bad.length ? `; not: ${bad.map((b) => b.what).join(' | ')}` : ''}`);
process.exit(bad.length ? 1 : 0);
