// Independent of the tapes. Real headed Brave, runner-local TEST only.
// As in windows-replay, enroll by UI and read the disposable local mailbox.
import { chromium } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as waitMs } from 'node:timers/promises';
import { parseMoneyUnits, formatMoneyUnits } from './money-units.mjs';
import { STACK_PORTS, CHAIN_PORTS, TEST_CHAIN_ID } from '../scripts/local-test-facts.mjs';

const { customerUrl, venueUrl, chainRpcUrl, outboxPath } = JSON.parse(
  fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'),
);
const report = (...a) => console.log('[funds]', ...a);
const usd = '0x000000000000000000000000000000000000d011';
const users = [];
let step = 'start',
  blocked = 0,
  errors = 0;
function readOutboxCode(outboxPath, email, previous = null) {
  if (!fs.existsSync(outboxPath)) return null;
  const lines = fs.readFileSync(outboxPath, 'utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes(email)) continue;
    try {
      const parsed = JSON.parse(line);
      const text = `${parsed.subject ?? ''} ${parsed.text ?? ''} ${parsed.html ?? ''} ${parsed.code ?? ''}`;
      const match = /\b(\d{6})\b/.exec(text);
      if (match && match[1] !== previous) return match[1];
    } catch {
      const match = /\b(\d{6})\b/.exec(line);
      if (match && match[1] !== previous) return match[1];
    }
  }
  return null;
}

async function waitForOutboxCode(outboxPath, email, previous = null, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const code = readOutboxCode(outboxPath, email, previous);
    if (code) return code;
    await waitMs(400);
  }
  return null;
}

async function exchangeQuery(venueUrl, endpoint, owner = null) {
  const ask = async (urlPath, body) => {
    const res = await fetch(`${venueUrl}${urlPath}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`exchange ${urlPath} HTTP ${res.status}`);
    return res.json();
  };
  if (!owner) return ask(endpoint);
  const info = await ask('/venue');
  const venueId = info?.venue?.id;
  const reply = await ask(endpoint, { account: { venueId, owner: String(owner).toLowerCase(), subAccount: null } });
  return { venueId, value: reply?.value };
}

async function enroll(page, who) {
  await page.goto(`${customerUrl}/register`);
  await page.getByLabel('Email', { exact: true }).fill(who.email);
  await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
  const code = await waitForOutboxCode(outboxPath, who.email);
  if (!code) throw new Error('local signup code never appeared in outbox');
  await page.getByLabel('The 6 digits', { exact: true }).fill(code);
  await page.getByLabel('Full name, as on your papers', { exact: true }).fill(who.fullName);
  await page.getByLabel('Born: day month year', { exact: true }).fill(who.dob);
  await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
  await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check();
  await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Open my account', exact: true }).click();
  await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
}
async function json(url, body) {
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  assert(res.ok);
  return res.json();
}
async function rpc(method, params = []) {
  const r = await json(chainRpcUrl, { jsonrpc: '2.0', method, params, id: 1 });
  assert(!r.error);
  return r.result;
}
async function gate() {
  const env = process.env;
  assert(process.platform === 'win32' && env.WINDOWS_BRAVE);
  assert(env.LOCAL_STACK_USER_VENUE === 'practice-test' && env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'test');
  assert(env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY === 'off' && env.LOCAL_STACK_LIVE_TEST_NETWORK !== 'on');
  assert(customerUrl === 'http://localhost:' + STACK_PORTS.customer);
  assert(venueUrl === 'http://127.0.0.1:' + STACK_PORTS['test-venue']);
  assert(chainRpcUrl === 'http://127.0.0.1:' + CHAIN_PORTS.gate && TEST_CHAIN_ID === 84532);
  const v = await json(venueUrl + '/venue'),
    h = await json(venueUrl + '/health'),
    w = await json('http://127.0.0.1:' + STACK_PORTS['test-wallet-provider'] + '/health');
  assert(v.label === 'TEST' && v.venue.practice === true && v.venue.proofLevel === 'simulator' && v.venue.id === h.venue);
  assert(h.ok && h.label === 'TEST' && h.source.kind === 'practice' && h.chainId === TEST_CHAIN_ID && w.ok && w.label === 'TEST');
  assert(BigInt(await rpc('eth_chainId')) === 84532n && BigInt(await rpc('eth_call', [{ to: usd, data: '0x313ce567' }, 'latest'])) === 6n);
  assert((await rpc('web3_clientVersion')).toLowerCase().includes('anvil'));
}
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  do {
    if (await fn()) return;
    await waitMs(350);
  } while (Date.now() < end);
  throw Error('deadline');
}
const compact = (s) => s.replace(/\s+/g, ' ').trim();
const text = async (loc) => compact(await loc.innerText());
const digest = (buf) => createHash('sha256').update(buf).digest('hex');
const built = digest(fs.readFileSync('apps/customer/dist/index.html'));
const ask = async (x, p) => (await exchangeQuery(venueUrl, p, x.owner)).value;
async function go(x, route) {
  await x.page.bringToFront();
  const resp = await x.page.goto(customerUrl + route, { waitUntil: 'domcontentloaded' });
  assert(resp.ok() && digest(await resp.body()) === built);
  assert(await x.page.evaluate(() => !!navigator.brave && document.visibilityState === 'visible' && document.hasFocus()));
}
async function account(tag) {
  step = tag + ' headed Brave';
  const profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'funds-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.WINDOWS_BRAVE,
    headless: false,
    ignoreDefaultArgs: true,
    viewport: { width: 1536, height: 864 },
    args: ['--remote-debugging-pipe', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', 'about:blank'],
  });
  const local = (url) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  await ctx.route('**/*', (r) => {
    if (local(r.request().url())) return r.continue();
    blocked++;
    return r.abort();
  });
  await ctx.routeWebSocket('**/*', (s) => {
    if (local(s.url())) s.connectToServer();
    else {
      blocked++;
      void s.close();
    }
  });
  const page = await ctx.newPage(),
    x = { tag, ctx, page, form: page.locator('.m-form:visible'), cost: 0n, proofs: new Map() };
  users.push(x);
  page.setDefaultTimeout(20000);
  page.on('pageerror', () => errors++);
  page.on('response', async (r) => {
    try {
      if (!r.ok()) return;
      const p = new URL(r.url()).pathname;
      if (p === '/api/v1/venue/status') {
        const v = await r.json();
        x.test =
          v.test === true &&
          v.label === 'TEST' &&
          v.venue?.proofLevel === 'simulator' &&
          v.venue?.practice === true &&
          v.chainId === 84532 &&
          v.deposit?.chainId === 84532 &&
          v.deposit?.token?.toLowerCase() === usd &&
          v.deposit?.tokenDecimals === 6;
      }
      if (/embeddedWallet\.(status|create)$/.test(p)) {
        const j = await r.json(),
          d = (Array.isArray(j) ? j[0] : j)?.result?.data;
        if (d?.wallet) {
          const address = d.wallet.address.toLowerCase();
          x.owner ??= address;
          const own = d.wallet.test === true && d.wallet.provider === 'test' && x.owner === address && /^0x[a-f0-9]{40}$/.test(address);
          if (!own) x.invalid = true;
          // The create response has only wallet and created. Require status independently for provider verification.
          if (p.endsWith('.status')) {
            x.valid = own && d.provider?.test === true && d.provider.id === 'test';
            if (!x.valid) x.invalid = true;
          }
        }
      }
      if (p.includes('/__test-wallet-provider/')) x.local = true;
    } catch {}
  });
  step = tag + ' sign up';
  await page.bringToFront();
  await enroll(page, {
    email: 'funds-' + randomBytes(8).toString('hex') + '@local-test.invalid',
    password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
    fullName: 'TEST Windows Funds',
    dob: '14061992',
  });
  step = tag + ' funded';
  await until(async () => x.valid && (await trading(x)) === parseMoneyUnits('10000'), 65000);
  await go(x, '/money');
  const tour = page.getByRole('dialog', { name: 'A short look around' });
  await until(async () => {
    if (await tour.isVisible()) await tour.locator('section:not([inert])').getByRole('button', { name: 'Skip', exact: true }).click();
    return x.test && x.local && (await text(page.locator('body'))).includes('$10,000.00');
  });
  report(tag, 'headed Brave active, TEST owner, practice venue, $10000, build', built);
  return x;
}
async function proof() {
  await gate();
  assert(users.length === 2 && users[0].owner !== users[1].owner);
  for (const x of users) {
    assert(x.valid && x.test && x.local && !x.invalid && new URL(x.page.url()).origin === customerUrl);
    assert(await x.page.evaluate(() => !document.documentElement.hasAttribute('data-try')));
    for (const route of ['/positions', '/open-orders', '/order-history']) assert((await ask(x, route)).length === 0);
  }
}
async function trading(x) {
  const b = (await ask(x, '/balances')).find((b) => b.asset.startsWith('USDC'));
  return b ? parseMoneyUnits(b.free) : null;
}
async function read(x) {
  const [t, w, g, n] = await Promise.all([
    trading(x),
    rpc('eth_call', [{ to: usd, data: '0x70a08231' + x.owner.slice(2).padStart(64, '0') }, 'latest']),
    rpc('eth_getBalance', [x.owner, 'latest']),
    rpc('eth_getTransactionCount', [x.owner, 'latest']),
  ]);
  return [t, BigInt(w) * 10n ** 12n, BigInt(g), BigInt(n)];
}
// svc-protocol practiceFees fills local owners by setting the balance, not a payment to list in Activity.
const initialGas = 10n ** 16n;
let last;
async function check(expected, nonces) {
  let now;
  await until(async () => {
    now = await Promise.all(users.map(read));
    return now.every(
      ([t, w, g, n], i) =>
        t === parseMoneyUnits(expected[2 * i]) && w === parseMoneyUnits(expected[2 * i + 1]) && n === BigInt(nonces[i]) && g > 0n,
    );
  }, 90000);
  last = now;
  report(
    'Trading USD, wallet USD, TEST ETH wei, nonce',
    JSON.stringify(now.map(([t, w, g, n]) => [formatMoneyUnits(t), formatMoneyUnits(w), String(g), String(n)])),
  );
}
async function same() {
  await proof();
  assert.deepEqual(await Promise.all(users.map(read)), last);
}
let mismatches = 0;
async function fee(x, from, before, after) {
  const end = BigInt(await rpc('eth_blockNumber'));
  const matches = [];
  for (let b = from + 1n; b <= end; b++) {
    const block = await rpc('eth_getBlockByNumber', ['0x' + b.toString(16), true]);
    for (const tx of block.transactions) if (tx.from.toLowerCase() === x.owner) matches.push(tx);
  }
  assert(matches.length === 1);
  const rec = await rpc('eth_getTransactionReceipt', [matches[0].hash]);
  assert(BigInt(rec.status) === 1n);
  const tx = matches[0];
  const block = await rpc('eth_getBlockByNumber', [rec.blockNumber, false]);
  const numbers = (obj, names) => Object.fromEntries(names.filter((k) => obj[k] != null).map((k) => [k, String(BigInt(obj[k]))]));
  const fields = [
    'gasUsed',
    'cumulativeGasUsed',
    'effectiveGasPrice',
    'stateGasUsed',
    'stateGasPrice',
    'l1Fee',
    'operatorFeeScalar',
    'operatorFeeConstant',
    'blobGasUsed',
    'blobGasPrice',
  ];
  const cost = BigInt(rec.gasUsed) * BigInt(rec.effectiveGasPrice) + BigInt(rec.l1Fee ?? 0);
  assert(BigInt(tx.value) === 0n && tx.to.toLowerCase() === usd);
  const debit = before - after;
  assert(debit > 0n && debit < 10n ** 15n);
  report(
    x.tag,
    'wallet debit detail',
    JSON.stringify({
      receipt: numbers(rec, fields),
      fields: Object.keys(rec).filter((k) => /gas|fee/i.test(k)),
      tx: numbers(tx, ['value', 'gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce', 'type']),
      block: numbers(block, ['gasUsed', 'baseFeePerGas', 'stateGasUsed', 'blockAccessListSize', 'gasLimit']),
      txCount: block.transactions.length,
      debit: String(debit),
      difference: String(debit - cost),
    }),
  );
  if (debit !== cost) {
    report('FAIL gas fee reconciliation', x.tag, 'difference wei', String(debit - cost));
    mismatches++;
  }
  assert(cost > 0n);
  x.cost += debit;
  report(x.tag, 'successful wallet receipt, gas calculation wei', String(cost));
}
// The isolated localhost stack always prefixes its TEST-only wording (local-stack-services/protocol.mjs).
const region =
  "TEST representation, not counsel's wording: I am not located in, or acting for anyone in, a region where this service is not available.";
const btn = (f, name) => f.getByRole('button', { name, exact: true });
const cash = (s) => '$' + s.replace(/\B(?=(\d{3})+\.)/g, ',');
const on = async (b) => (await b.isVisible()) && (await b.isEnabled()) && (await b.getAttribute('aria-disabled')) !== 'true';
async function action(x, kind, amount, arrives, to, expected, nonces, fromTrading = false, repeat = false) {
  const id = x.tag + ' ' + kind + ' ' + amount;
  const stage = (s) => (step = id + ' ' + s);
  const { form: f, page } = x;
  const wallet = kind === 'move' || (to && !fromTrading);
  stage('Money');
  await go(x, '/money');
  await until(
    async () => /\$[\d,]+\.\d\d/.test(await text(page.locator('.money'))) && (await page.locator('.m-form,.m-doors').count()) > 0,
  );
  if ((await page.locator('.m-doors').isVisible()) && kind !== 'move')
    await page
      .locator('.m-doors button')
      .filter({ hasText: kind === 'withdraw' ? 'Withdraw' : 'Send' })
      .click();
  else {
    const tab = f.getByRole('tab', { name: to ? /^(Send|People)$/ : /^(Move|Withdraw)$/ });
    if (await tab.count()) await tab.click();
    else await go(x, '/money/move' + (to ? '?do=send' : kind === 'withdraw' ? '?do=withdraw' : ''));
  }
  stage('direction');
  if (to) {
    assert(to !== x && users.includes(to));
    const box = f.getByPlaceholder('0x…');
    await until(
      async () => (await box.isVisible()) || (await btn(f, 'To an address').isVisible()) || (await btn(f, 'New address').isVisible()),
    );
    if (!(await box.isVisible()) && (await btn(f, 'To an address').isVisible())) await btn(f, 'To an address').click();
    await until(async () => (await box.isVisible()) || (await btn(f, 'New address').isVisible()));
    if (!(await box.isVisible())) await btn(f, 'New address').click();
    await box.fill(to.owner);
    const choice = btn(f.locator('.m-mini'), wallet ? 'Your wallet' : 'Trading');
    if (await choice.isVisible()) await choice.click();
  } else {
    const from = f
      .getByRole('radiogroup', { name: 'From', exact: true })
      .getByRole('radio', { name: wallet ? 'Your wallet' : 'Trading', exact: true });
    await from.click();
    assert((await from.getAttribute('aria-checked')) === 'true');
  }
  stage('review button');
  const field = f.locator('.m-amount input');
  await field.fill(amount);
  const review = f.locator('.m-go').filter({ hasText: /^Review/ });
  await until(() => on(review));
  await review.click();
  stage('review details');
  const hold = f.locator('button.hold');
  await hold.waitFor();
  const checks = [
    kind === 'withdraw'
      ? 'Withdraw to your wallet'
      : kind === 'move'
        ? 'Move ' + cash(amount) + ' from your wallet to trading'
        : 'Send ' + cash(amount) + ' from ' + (wallet ? 'your wallet' : 'trading') + ' to',
    'Leaves ' + cash(amount),
    'Arrives ' + cash(arrives),
    'Base Sepolia',
    'Your wallet signs',
    'Hold to ' + kind + ' ' + cash(amount),
  ];
  if (!wallet) checks.push('Fee $1.00');
  const checkReview = async () => {
    const s = await text(f);
    return checks.every((a) => s.includes(a)) && (!to || (await text(f.locator('.m-address'))).toLowerCase() === to.owner);
  };
  await until(checkReview);
  stage('review checks');
  const prompt = f.locator('.m-check');
  if (repeat) {
    stage('duplicate warning only');
    await until(async () => /Once more:.*already went this way/.test(await text(f)) && !(await on(hold)));
    await same();
    report(id, 'repeat review flagged, Hold unavailable, untouched, balances unchanged');
    return;
  }
  if (await prompt.count()) {
    assert((await prompt.count()) === 1 && (await text(prompt)) === region);
    await prompt.click();
    assert(await prompt.locator('input').isChecked());
    report(id, 'expected TEST region prompt');
  }
  if (to) {
    await f.locator('.four input').fill(to.owner.slice(-4));
    report(id, 'entire destination matched other TEST user before suffix');
  }
  if (wallet) {
    stage('network cost');
    await until(async () => /Fee (About |Less than |The network)/i.test(await text(f)));
    const estimated = (await text(f)).match(/Fee (About |Less than )?\$[\d.]+/i);
    report(id, 'network estimate', estimated?.[0] ?? 'network fee shown');
  }
  stage('ready');
  await until(() => on(hold));
  await same();
  const before = last[users.indexOf(x)][2];
  const from = BigInt(await rpc('eth_blockNumber'));
  assert((await checkReview()) && (await on(hold)));
  report(id, 'review verified, arrives', arrives, 'fee', wallet ? 'network' : '1.00', 'Hold once');
  stage('hold');
  await hold.click({ delay: 1500 });
  stage('settle');
  await check(expected, nonces);
  if (wallet) {
    stage('network receipt');
    await fee(x, from, before, last[users.indexOf(x)][2]);
  }
  stage('dollar and gas conservation');
  for (const [i, u] of users.entries()) assert(last[i][2] + u.cost === initialGas);
  report(id, 'settled');
}
async function history(x, expected, tradingUSD) {
  step = x.tag + ' Money reload';
  await go(x, '/money');
  await x.page.reload({ waitUntil: 'domcontentloaded' });
  await until(async () => (await text(x.page.locator('.money'))).includes(cash(tradingUSD)));
  report(x.tag, 'Money after reload', tradingUSD);
  step = x.tag + ' Activity';
  await go(x, '/money/activity');
  const rows = x.page.locator('.a-line button.item');
  const checkRows = async () => {
    const lines = (await rows.allInnerTexts()).map(compact);
    return (
      lines.length === expected.length &&
      expected.every(([name, amount]) => lines.filter((l) => l.includes(name) && l.includes(amount)).length === 1)
    );
  };
  await until(checkRows, 60000);
  step = x.tag + ' Activity reload';
  await x.page.reload({ waitUntil: 'domcontentloaded' });
  await until(checkRows, 60000);
  report(x.tag, 'once each before and after reload', JSON.stringify(expected));
  for (const [name, amount] of expected) {
    if (!['USDC received', 'USDC sent', 'USDC withdrawn'].includes(name)) continue;
    step = x.tag + ' expand ' + amount;
    const row = rows.filter({ hasText: amount });
    await row.click();
    const expanded = x.page.locator('.a-line.open');
    await until(async () => {
      const ref = (await text(expanded)).match(/0x[a-f0-9]{6}…[a-f0-9]{6}/i)?.[0];
      if (!ref) return false;
      x.proofs.set(amount, ref.toLowerCase());
      return true;
    }, 6000);
    await row.click();
  }
}
async function diagnostics() {
  for (const u of users) {
    const p = u.page;
    report(u.tag, JSON.stringify({ owner: !!u.valid, status: !!u.test, client: !!u.local, invalid: !!u.invalid }));
    const d = await p
      .evaluate(() => {
        const t = document.body.innerText,
          form = document.querySelector('.m-form')?.innerText ?? '';
        return {
          tour: !!document.querySelector('.ar'),
          money: !!document.querySelector('.money'),
          statuses: [
            'Withdraw',
            'Review',
            'Move',
            'Send',
            'Arrives',
            'Fee',
            'Your wallet signs',
            'Base Sepolia',
            'Hold',
            'To an address',
            'New address',
            'Dollars in your wallet',
            'Trading',
            'People',
            'on its way',
            'failed',
            'not available',
            'No answer',
            'Try again',
            'sent',
            'deposited',
            'received',
            'trading',
          ].filter((w) => form.includes(w)),
          checks: document.querySelectorAll('.m-check').length,
          hold: !!document.querySelector('button.hold'),
          rows: document.querySelectorAll('.a-line').length,
          types: [...document.querySelectorAll('.a-line button.item')].map((r) => [
            r.innerText.match(/USDC (?:received|sent|moved to (?:your wallet|trading)|withdrawn)/)?.[0],
            r.innerText.match(/[+−]?\$[\d,]+\.\d\d|[+]0\.001 ETH/g),
          ]),
          amounts: (form || t).match(/[+−]?\$[\d,]+\.\d\d/g)?.slice(0, 24),
        };
      })
      .catch(() => null);
    report(u.tag, JSON.stringify(d));
    if (u.valid) {
      const r = await read(u).catch(() => null);
      if (r) report(u.tag, 'units', ...r.map(String));
    }
  }
}
try {
  await gate();
  report('loopback only, TEST simulator and wallet, local Anvil 84532, TEST USD decimals 6');
  const a = await account('A'),
    b = await account('B');
  step = 'initial';
  await proof();
  await check(['10000', '0', '10000', '0'], [0, 0]);
  assert(last.every((row) => row[2] === initialGas));
  await action(a, 'withdraw', '81.37', '80.37', null, ['9918.63', '80.37', '10000', '0'], [0, 0]);
  await action(a, 'send', '23.12', '23.12', b, ['9918.63', '57.25', '10000', '23.12'], [1, 0]);
  await action(b, 'send', '3.11', '3.11', a, ['9918.63', '60.36', '10000', '20.01'], [1, 1]);
  await action(a, 'move', '60.36', '60.36', null, ['9978.99', '0', '10000', '20.01'], [2, 1]);
  await action(b, 'move', '20.01', '20.01', null, ['9978.99', '0', '10020.01', '0'], [2, 2]);
  await action(a, 'send', '12.83', '11.83', b, ['9966.16', '0', '10020.01', '11.83'], [2, 2], true);
  await history(
    a,
    [
      ['USDC moved to your wallet', '$80.37'],
      ['USDC sent', '−$23.12'],
      ['USDC received', '+$3.11'],
      ['USDC moved to trading', '$60.36'],
      ['USDC withdrawn', '−$12.83'],
    ],
    '9966.16',
  );
  await history(
    b,
    [
      ['USDC received', '+$23.12'],
      ['USDC sent', '−$3.11'],
      ['USDC moved to trading', '$20.01'],
      ['USDC received', '+$11.83'],
    ],
    '10020.01',
  );
  step = 'paired transfer references';
  for (const [left, right] of [
    ['−$23.12', '+$23.12'],
    ['+$3.11', '−$3.11'],
    ['−$12.83', '+$11.83'],
  ]) {
    assert(a.proofs.get(left) && a.proofs.get(left) === b.proofs.get(right));
    report('two expanded receipts matched', left, right);
  }
  await action(a, 'send', '12.83', '11.83', b, null, null, true, true);
  step = 'post reload conservation';
  await same();
  assert(last.reduce((sum, [t, w]) => sum + t + w, 0n) === parseMoneyUnits('19998'));
  report('Six confirmations and exact USD checks complete, gas mismatches', mismatches);
  step = 'receipt gas versus wallet debit';
  assert.equal(mismatches, 0);
  report('PASS six holds, $19998 after two fees, gas reconciled, no orders or positions');
} catch (e) {
  report('FAIL', step, e.name, e.stack?.match(/brave-funds.mjs:\d+:\d+/g)?.slice(0, 4));
  await diagnostics().catch(() => {});
  process.exitCode = 1;
} finally {
  report('off-host requests blocked', blocked, 'page exceptions', errors);
  if (errors) process.exitCode = 1;
  for (const x of users) await x.ctx.close().catch(() => {});
}
