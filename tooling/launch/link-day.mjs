// The day itself, press by press, as the two people do it: accounts, the seller's own wallet, the signed text, $10 there and back, $500 there and back,
// and what has to be refused. The network is a copy of Base on this machine, so the contract is the real one and the dollars aren't.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { OUTSIDE, SITE } from './settings.mjs';
import { ROOT, containers, onHost, pause, run, said } from './stack.mjs';
import { post } from './person.mjs';
import { openDoor } from './node-door.mjs';
import { PARTS } from './ways-back.mjs';
import { doors } from './doors.mjs';

const need = createRequire(new URL('../../apps/customer/package.json', import.meta.url));
const { privateKeyToAccount } = need('viem/accounts');
const { createPublicClient, createTestClient, http, encodeAbiParameters, keccak256, parseAbi, toHex, parseEther, formatUnits } =
  need('viem');
const { chromium } = createRequire(import.meta.url)('@playwright/test');
const { installTestWallet } = await import(new URL('../../apps/customer/tests/real-app/test-wallet.mjs', import.meta.url).href);
const NODE = 'http://127.0.0.1:8545';
/** Which part of the rehearsal this machine plays. They run side by side, each on a machine of its own. */
const PART = process.env.PART || 'day';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const keys = JSON.parse(readFileSync('/root/keys.json', 'utf8'));
const at = Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, privateKeyToAccount(k).address]));
const began = Date.now();
const say = (words) => console.log(`■ ${Math.round((Date.now() - began) / 1000)} s  ${words}`);
let held = 0;
const ok = (is, words) => {
  if (!is) throw new Error(`NOT SO: ${words}`);
  held += 1;
  say(`ok  ${words}`);
};
const box = (name) => readFileSync(`${process.env.BOXES}/${name}.sh`, 'utf8');
const PICTURES = '/root/pictures';
mkdirSync(PICTURES, { recursive: true });

// ---- the network
const net = { transport: http(NODE), cacheTime: 0 };
const read = createPublicClient(net);
const anvil = createTestClient({ ...net, mode: 'anvil' });
const ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);
const has = (who) => read.readContract({ address: USDC, abi: ABI, functionName: 'balanceOf', args: [who] });
const moves = async (from, to) =>
  (
    await read.getContractEvents({
      address: USDC,
      abi: ABI,
      eventName: 'Transfer',
      args: { from, to },
      fromBlock: first,
      toBlock: 'latest',
    })
  ).map((l) => formatUnits(l.args.value, 6));
const first = await read.getBlockNumber();
ok((await read.getChainId()) === 8453, 'the copy of Base answers as network 8453');
const give = async (who, units) => {
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, 9n]));
  await anvil.setStorageAt({ address: USDC, index: slot, value: toHex(units, { size: 32 }) });
};
await give(at.payer, 510_000_000n);
for (const who of ['payer', 'paid']) await anvil.setBalance({ address: at[who], value: parseEther('0.001') });
ok((await has(at.payer)) === 510_000_000n && (await has(at.paid)) === 0n, 'the payer holds 510 USDC, the seller none, and both some ETH');

// ---- the wallet's own way to the network, which can lose an answer
const walletDoor = await openDoor({ to: NODE, port: 8546 });

// ---- browsers
const home = `${OUTSIDE}/browser`;
mkdirSync(`${home}/.pki/nssdb`, { recursive: true });
run('certutil', ['-N', '--empty-password', '-d', `sql:${home}/.pki/nssdb`]);
run('certutil', ['-A', '-t', 'C,,', '-n', 'rehearsal', '-i', `${OUTSIDE}/ca.pem`, '-d', `sql:${home}/.pki/nssdb`]);
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  env: { ...process.env, HOME: home },
});
let shots = 0;
const shot = (page, name) =>
  page.screenshot({ path: `${PICTURES}/${String((shots += 1)).padStart(2, '0')}-${name}.png`, fullPage: true }).catch(() => {});
async function someone(name, wallet) {
  return inBrowser(await browser.newContext({ baseURL: SITE, viewport: { width: 1280, height: 900 } }), name, wallet);
}
/** A new tab in a browser that is there already: what the page kept in it is still there. The wallet is the same one. */
async function inBrowser(ctx, name, wallet, isOpen = false) {
  const page = await ctx.newPage();
  const w = wallet
    ? await installTestWallet(page, { chainId: 8453, privateKey: keys[wallet], rpcUrl: walletDoor.url, name: 'MetaMask' })
    : null;
  // A real wallet knows this page again in a new tab, unless it is locked.
  if (isOpen) await page.evaluate(() => window.__testWalletAuthorised(true));
  const bad = [];
  page.on('response', async (res) => {
    if (res.status() >= 400 && res.url().includes('/api/'))
      bad.push(`${res.status()} ${new URL(res.url()).pathname} ${(await res.text().catch(() => '')).slice(0, 160)}`);
  });
  page.on('pageerror', (err) => bad.push(`page error: ${err.message.slice(0, 200)}`));
  return { name, page, wallet: w, bad, ctx, as: wallet };
}
const words = (page) =>
  page
    .locator('body')
    .innerText()
    .catch(() => '');
/** Presses whatever of `press` stands there, one after the other, until `until` can be read. `holds`: buttons that are held. */
async function until(who, done, { press = [], seconds = 60, what = String(done) } = {}) {
  const { page } = who;
  const end = Date.now() + seconds * 1000;
  const pressed = [];
  const tries = new Map();
  for (;;) {
    const now = await words(page);
    if (done instanceof RegExp ? done.test(now) : await done(now)) return now;
    if (Date.now() > end) {
      await shot(page, 'stuck');
      const buttons = await page
        .getByRole('button')
        .allInnerTexts()
        .catch(() => []);
      throw new Error(
        `${who.name} waited ${seconds} s for ${what}\npressed: ${pressed.join(' > ')}\nat ${page.url()}\n${now.slice(0, 2500)}\nbuttons: ${buttons.join(' | ')}\nrefused: ${who.bad.slice(-12).join('\n  ')}`,
      );
    }
    // What was pressed least comes first, so that a button which takes back another one's step never keeps the walk going round.
    const times = (name) => tries.get(String(name)) ?? 0;
    for (const name of [...press].sort((a, b) => times(a) - times(b))) {
      const one = page
        .getByRole('button', { name, exact: typeof name === 'string' })
        .filter({ visible: true })
        .first();
      if (!(await one.isVisible().catch(() => false)) || !(await one.isEnabled().catch(() => false))) continue;
      const label = (await one.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60);
      tries.set(String(name), times(name) + 1);
      await one.click({ timeout: 2000, delay: /hold/i.test(label) ? 2500 : 0 }).catch(() => {});
      if (pressed.at(-1) !== label) pressed.push(label);
      break;
    }
    await pause(400);
  }
}

// ---- the boxes that ask, with somebody at the keyboard
const typed = (script, answers) => run('bash', ['-c', script], { input: `${answers.join('\n')}\n`, allow: true });
/** A browser with a founder's signing wallet in it. */
async function signer(where, founder) {
  const ctx = await where.newContext();
  const page = await ctx.newPage();
  const account = privateKeyToAccount(keys[founder]);
  let shown = '';
  await page.exposeFunction('__sign', async (hex) => {
    shown = Buffer.from(hex.slice(2), 'hex').toString();
    return account.signMessage({ message: { raw: hex } });
  });
  await page.addInitScript((address) => {
    window.ethereum = {
      on() {},
      removeListener() {},
      request: async ({ method, params }) =>
        /accounts/i.test(method)
          ? [address]
          : method === 'eth_chainId'
            ? '0x2105'
            : method === 'personal_sign'
              ? window.__sign(params[0])
              : null,
    };
  }, account.address);
  return { ctx, page, read: () => shown };
}
/** A box that prints an address and waits until a wallet has signed there. */
async function signed(name, founder, lasts = '12 hours') {
  const child = spawn('bash', ['-c', box(name).replace('--rm -it', '--rm -i').replace('12 hours', lasts)], { cwd: '/root' });
  let text = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (text += d));
  const over = new Promise((done) => child.on('exit', done));
  for (let i = 0; i < 120 && !/http:\/\/127\.0\.0\.1:4611\/\S+/.test(text); i += 1) await pause(250);
  const url = /http:\/\/127\.0\.0\.1:4611\/\S+/.exec(text)?.[0];
  if (!url) throw new Error(`${name} gave no address: ${text}`);
  const { ctx, page, read: wasShown } = await signer(browser, founder);
  await page.goto(url);
  let ended = false;
  void over.then(() => (ended = true));
  for (let i = 0; i < 100 && !ended; i += 1) {
    await page
      .locator('#go:visible')
      .click({ timeout: 500 })
      .catch(() => {});
    await pause(300);
  }
  await shot(page, name);
  await ctx.close();
  return { text, shown: wasShown() };
}

try {
  for (const one of containers())
    if (one.health !== 'healthy' && one.state !== 'exited') console.log('  ', one.name, one.state, one.health);
  ok(
    containers().some((c) => c.name === 'svc-get-paid' && c.health === 'healthy'),
    'the service of the payment links runs on network 8453 without a signed text',
  );
  ok(!containers().some((c) => c.name === 'svc-money'), 'svc-money isn’t started');

  // 1. the seller's account, by the box
  const invite = readFileSync(`${ROOT}/.env.d/recovery-sheet.txt`, 'utf8')
    .split('\n')
    .filter((l) => /^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/.test(l));
  const seller = await someone('the seller', 'paid');
  const email = 'seller@mail.intafaced.test';
  const made = typed(box('account'), [invite[0], 'the_seller', email, 'four-words-nobody-says-9']);
  ok(/\n?200\n/.test(made.text), `the box opens the seller's account: ${made.text.replace(/\s+/g, ' ').slice(0, 200)}`);
  const again = typed(box('account'), [invite[0], 'somebody_else', 'else@mail.intafaced.test', 'four-words-nobody-says-8']);
  ok(!/\n?200\n/.test(again.text), `the same invitation opens no second one: ${again.text.replace(/\s+/g, ' ').slice(0, 200)}`);

  // The box waits for the code while the mail is under way.
  const asks = spawn('bash', ['-c', box('mail')], { cwd: '/root' });
  let answered = '';
  for (const out of [asks.stdout, asks.stderr]) out.on('data', (d) => (answered += d));
  const done = new Promise((over) => asks.on('exit', over));
  asks.stdin.end(`${(await post(email).catch((err) => (console.log(answered), asks.kill(), Promise.reject(err)))).code}\n`);
  await done;
  ok(/"confirmed":true.* 200/.test(answered), `the seller's e-mail is confirmed: ${answered.replace(/\s+/g, ' ').slice(0, 300)}`);

  // 2. sign in, in a browser
  let { page } = seller;
  await page.goto('/login');
  await page.getByRole('button', { name: 'Password', exact: true }).click({ timeout: 30_000 });
  await page.getByLabel('Email, phone or handle').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('four-words-nobody-says-9');
  const before = await fetch(`https://mail.intafaced.test:8443/?to=${encodeURIComponent(email)}`).then((r) => r.json());
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  for (let i = 0; i < 60 && /login/.test(new URL(page.url()).pathname); i += 1) {
    if (
      await page
        .getByRole('heading', { name: 'Verify this browser' })
        .isVisible()
        .catch(() => false)
    ) {
      await page.getByLabel('6-digit code', { exact: true }).fill((await post(email, before.length)).code);
      await page.waitForURL((u) => !/login/.test(u.pathname), { timeout: 30_000 });
    }
    await pause(500);
  }
  await shot(page, 'signed-in');
  ok(!/login/.test(new URL(page.url()).pathname), 'the seller is signed in');

  // 3. no link before the seller's own wallet stands there
  await page.goto('/my/get-paid');
  await until(seller, /Set your own wallet first/, { seconds: 40 });
  await shot(page, 'own-wallet-first');
  ok(!/What are you selling/.test(await words(page)), 'the page asks for the own wallet first and makes no link');
  await until(seller, /Your own wallet\s+0x/i, {
    press: ['Choose your wallet', /^Use 0x\S+ instead$/, /^Use 0x[^ ]+$/, /^MetaMask/, 'Use another wallet'],
    seconds: 90,
  });
  await shot(page, 'paid-into');
  ok((await words(page)).toLowerCase().includes(at.paid.toLowerCase()), 'the seller’s own wallet stands there, whole');
  ok(seller.wallet.sends.length === 0, 'for that the wallet signed and sent nothing');

  const link = async (line) => {
    await page.goto('/my/get-paid');
    const field = page.getByLabel(/^Product and price/).first();
    await field.waitFor({ timeout: 30_000 });
    await field.fill(line);
    await until(seller, async () => /link-/.test(page.url()), { press: ['Create link'], what: 'the page of the new link' });
    await until(seller, /#to=0x/i, { what: 'the link', seconds: 30 });
    const url = await page.getByRole('link', { name: 'Open payment page' }).getAttribute('href');
    ok(url.toLowerCase().endsWith(`#to=${at.paid.toLowerCase()}`), `a link for “${line}” that ends in the seller’s address`);
    return url;
  };
  const PAY = ['MetaMask', /^Pay \$/, /^Send \$/];
  const open = async (url) => {
    const payer = await someone('the payer', 'payer');
    await payer.page.goto(url);
    await until(payer, /Payment method|Pay \$/, { seconds: 40 });
    return payer;
  };
  const ten = await link(PART === 'day' ? 'Lunch $10' : 'Coffee $10');

  if (PART !== 'day') {
    const c = {
      ...{
        PAY,
        at,
        keys,
        seller,
        link,
        open,
        until,
        words,
        shot,
        say,
        ok,
        has,
        give,
        moves,
        anvil,
        read,
        signed,
        signer,
        box,
        browser,
        chromium,
      },
      ...{ walletDoor, NODE, USDC, BOXES: process.env.BOXES, home },
      /** The same browser in a new tab. */
      again: async (who, isOpen = true) => {
        const next = await inBrowser(who.ctx, who.name, who.as, isOpen);
        if (who === seller) {
          page = next.page;
          Object.assign(seller, next);
        }
        return next;
      },
    };
    await (PART === 'doors' ? doors(c, ten) : PARTS[PART](c, ten));
    console.log(`\n${held} of ${held} held (${PART})`);
    await browser.close();
    process.exit();
  }

  // 4. without the signed text nothing opens
  {
    const payer = await open(ten);
    await until(payer, /real money aren.t open here/i, { press: PAY, seconds: 60, what: 'the refusal without a signed text' });
    await shot(payer.page, 'shut');
    ok(
      payer.wallet.sends.length === 0 && (await moves(at.payer, at.paid)).length === 0,
      'without the signed text nothing is paid, and the page says it',
    );
    await payer.page.context().close();
  }

  // 5. both sign
  const one = await signed('sign-first', 'nino');
  ok(/signed once/.test(one.text), `the first founder has signed:\n${one.shown}`);
  {
    const payer = await open(ten);
    await until(payer, /real money aren.t open here/i, { press: PAY, seconds: 60, what: 'the refusal with one signature' });
    ok(payer.wallet.sends.length === 0, 'with one signature nothing is paid either');
    await payer.page.context().close();
  }
  const two = await signed('sign-second', 'phantom');
  ok(/both have signed/.test(two.text) && two.shown === one.shown, 'the second founder has signed the same words');

  // 6. there and back, twice
  const thereAndBack = async (url, amount, n) => {
    const payer = await open(url);
    const from = Date.now();
    await until(payer, /^\s*(Received|Paid)\s*$/m, { press: PAY, seconds: 90, what: '“Received”' });
    await shot(payer.page, `${amount}-received`);
    ok(
      true,
      `$${amount}: “Received” ${Math.round((Date.now() - from) / 1000)} s after the first press; the wallet was asked: ${[...payer.wallet.requests.map((r) => r.method), ...payer.wallet.sends.map((s) => s.method)].join(', ')}`,
    );
    ok((await moves(at.payer, at.paid)).filter((x) => x === amount).length === 1, `$${amount} moved once, from the payer to the seller`);
    await until(payer, /^\s*Paid\s*$/m, { seconds: 400, what: '“Paid”' });
    ok(
      true,
      `$${amount}: “Paid” after ${Math.round((Date.now() - from) / 1000)} s on this copy, where a block is final after about two minutes`,
    );
    await shot(payer.page, `${amount}-paid`);
    const offer = (await words(payer.page)).match(/Payment ID\s+(\S+)/)?.[1];
    ok(offer, `the payer reads a payment ID`);
    // the seller gives it back
    const code = new URL(url).pathname.split('/').pop();
    await page.goto(`/my/get-paid/paid-${code}.${offer}`);
    await until(seller, async () => (await moves(at.paid, at.payer)).filter((x) => x === amount).length === 1, {
      press: ['Refund', /^Hold to refund/, /^Hold to send/],
      seconds: 120,
      what: `the refund of ${amount} on the network`,
    });
    await shot(page, `${amount}-refunded`);
    ok(true, `the seller gave $${amount} back from their own wallet`);
    await until(payer, /Refunded/, { seconds: 60 });
    await shot(payer.page, `${amount}-back`);
    ok((await moves(at.paid, at.payer)).length === n, `it went back once, and the payer reads “Refunded”`);
    await payer.page.context().close();
  };
  await thereAndBack(ten, '10', 1);
  await thereAndBack(await link('Camera $500'), '500', 2);
  ok((await has(at.payer)) === 510_000_000n && (await has(at.paid)) === 0n, 'everybody has what they had');

  // 7. the day is full to the cent
  {
    const payer = await open(await link('One cent more $0.01'));
    await until(payer, /real money aren.t open here/i, { press: PAY, seconds: 60, what: 'the refusal of one cent more' });
    await shot(payer.page, 'day-full');
    ok((await moves(at.payer, at.paid)).length === 2, '$1,020 are through, and one cent more is refused');
    await payer.page.context().close();
  }
  // 8. shut it, and the platform stands
  run('bash', ['-c', box('shut')]);
  ok(onHost('look').ok, 'the host says how it is');
  console.log(`\n${held} of ${held} held`);
} catch (err) {
  console.log(`\n✖ ${err.stack}`);
  console.log(said('svc-get-paid', 40));
  for (const name of ['svc-identity', 'svc-edge', 'svc-protocol']) console.log(name, said(name, 12));
  process.exitCode = 1;
}
await browser.close();
process.exit();
