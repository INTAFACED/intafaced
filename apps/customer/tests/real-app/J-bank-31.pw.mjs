// World: book, restart, stack, freeze, gates
// A one-off look at #17206 on a scratch branch. It is never merged.
import { randomBytes, randomUUID } from 'node:crypto';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, api, json, mailedLines, restartService, signOutBrowser, signUpInBrowser, staffFreeze, testPerson, tool } from './stack.mjs';
import { signUp } from './desk.mjs';
import { connectVenueWallet, testDeposit, venueForThisFile } from './venue.mjs';
import { fundAtPartner, holdAtPartner, partnerBookMoves } from './partner.mjs';

process.env.LOCAL_STACK_SHORT_WAY_IN = 'on';
test.describe.configure({ mode: 'default' });
venueForThisFile(test);
test.beforeAll(async () => {
  test.setTimeout(400_000);
  for (const service of ['identity', 'bank', 'agents', 'p2p', 'protocol']) await restartService(service);
});

const DETOUR = /kyc_required|step_up_required|tier\.insufficient|mfa\.required|Verification tier/;
const say = (what, value) => console.log(`LOOK ${what}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
const short = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 260)}`;
const code = (res) => res.body?.error?.data?.intafacedCode ?? res.body?.error?.data?.cause?.code ?? res.body?.intafacedCode ?? null;
const query = (path, input) => `${path}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;

test('look 1: a new person who verified nothing opens every page, bank pages included', async ({ page }) => {
  test.setTimeout(400_000);
  const refused = [];
  page.on('response', async (r) => {
    if (r.status() < 400 || !r.url().includes('/api/')) return;
    const text = await r.text().catch(() => '');
    if (DETOUR.test(text)) refused.push(`${r.status()} ${new URL(r.url()).pathname} ${text.slice(0, 160)}`);
  });
  await signUp(page, 'lookall');
  for (const path of ['/home', '/bank/cards', '/bank/spaces', '/bank/ramps/new', '/money', '/money?withdraw=partner', '/money/activity', '/money/pnl', '/money/move', '/p2p', '/agents', '/agents/new', '/agents/connect', '/wallet', '/wallet/send', '/trade/futures', '/trade/convert', '/trade/risk/rules', '/uc/assets', '/uc/account', '/account/investing']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const text = await page.locator('body').innerText();
    const lines = [...new Set(text.split('\n').map((l) => l.trim()).filter((l) => /verif|confirm it.s you|identity|second factor/i.test(l)))].slice(0, 6);
    say(`page ${path} at ${new URL(page.url()).pathname}`, { lines, detoursSoFar: refused.length });
  }
  say('detours', refused);
  expect(refused).toEqual([]);
});

test('look 2: money out of the bank and off the exchange, without a second confirmation', async ({ page }) => {
  test.setTimeout(400_000);
  const who = await signUp(page, 'lookout');
  await holdAtPartner(who);
  const session = await api(who);
  await fundAtPartner(who, `look-${randomUUID().slice(0, 8)}`, 'USDT', '50');
  const out = `0x${randomBytes(20).toString('hex')}`;
  const saved = await session.post('/api/bank/trpc/ramps.destinations.save', { assetId: 'USDT', network: 'base', ref: out, label: 'TEST look wallet' });
  say('save address', short(saved));
  expect(saved.status).toBe(200);
  const { destinationId } = saved.body.result.data;
  const mails = () => mailedLines(who.email, 'withdraw-address-approval');
  const asked = await session.post('/api/bank/trpc/ramps.destinations.approval.requestMail', { destinationId });
  expect(asked.status, short(asked)).toBe(200);
  await expect.poll(() => mails().length, { timeout: 20_000 }).toBeGreaterThan(0);
  const token = /link=approveAddress\?token=(\S+)/.exec(mails().at(-1))?.[1];
  const approved = await session.post('/api/bank/trpc/ramps.destinations.approval.confirmLink', { token });
  say('approve address', short(approved));
  expect(approved.status).toBe(200);
  say('age', tool('local-test-stack.mjs', 'age-addresses', who.email, '25').slice(-120));
  const ask = { assetId: 'USDT', networkId: 'base', address: out, amount: '5' };
  const quote = await session.get(query('/api/bank/trpc/ramps.partnerSend.quote', ask));
  say('bank quote', short(quote));
  const sent = await session.post('/api/bank/trpc/ramps.partnerSend.start', { requestId: randomUUID(), ...ask, fee: quote.body.result.data.fee });
  say('bank send', short(sent));
  expect(sent.status).toBe(200);
  const moves = (await partnerBookMoves(session.userId)).filter((m) => m.key.startsWith('bank.partner-send:'));
  say('moves at the TEST partner', moves);
  expect(moves).toHaveLength(2);

  const key = generatePrivateKey();
  const wallet = privateKeyToAccount(key);
  const owner = wallet.address.toLowerCase();
  await connectVenueWallet(who, key);
  await testDeposit(owner, 'USDC', '50', `84532:0x${randomBytes(32).toString('hex')}:0`);
  await fundAtPartner(who, `look-${randomUUID().slice(0, 8)}`, 'USDC', '50');
  const own = { moveId: randomUUID(), assetId: 'USDC', amount: '5', wallet: owner, direction: 'out' };
  const words = await session.get(query('/api/bank/trpc/ownMoves.message', own));
  expect(words.status, short(words)).toBe(200);
  const walletSignature = await wallet.signMessage({ message: words.body.result.data.message });
  const moved = await session.post('/api/bank/trpc/ownMoves.toWallet', { ...own, walletSignature });
  say('bank to the own wallet', short(moved));
  expect(moved.status).toBe(200);
  const again = await session.post('/api/bank/trpc/ownMoves.toWallet', { ...own, walletSignature });
  const kept = await session.get(query('/api/bank/trpc/ownMoves.list', { limit: 10 }));
  say('asked twice, kept once', `${again.status} ${short(kept)}`);
  expect(kept.body.result.data).toHaveLength(1);
  const intent = { kind: 'withdraw', asset: 'USDC', amount: '5', destination: `0x${randomBytes(20).toString('hex')}`, withdrawalKey: `withdraw:${session.userId}:look:1` };
  const prep = await session.post('/api/v1/venue/prepare', { owner, signer: { role: 'owner', address: owner }, intent });
  say('exchange withdrawal prepared', short(prep));
  expect(prep.status).toBe(200);
  const t = prep.body.prepared.typedData;
  const signature = await wallet.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  const done = await session.post('/api/v1/venue/submit', { actionKey: prep.body.actionKey, signature: { digest: prep.body.prepared.digest, signature, signedBy: owner } });
  say('exchange withdrawal sent', short(done));
  expect(done.status).toBe(200);
  expect(done.body.outcome.accepted).toBe(true);

  const userId = await staffFreeze(who);
  const after = await session.get('/api/bank/trpc/portfolio.summary');
  say('frozen, next request', short(after));
  expect(after.status).not.toBe(200);
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  }).then(json);
  say('frozen, sign-in', short(login));
  expect(login.body?.result?.data?.accessToken).toBeUndefined();
  say('frozen user', userId.length > 0 ? 'yes' : 'no');
});

test('look 3: a person on the sanctions list still gets into nothing', async ({ page }) => {
  test.setTimeout(200_000);
  const who = testPerson('lookheld');
  await page.route('**/api/identity/trpc/auth.signUpFinish', (route) =>
    route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), legalName: 'TEST Listed Person' }) }),
  );
  const trading = await signUpInBrowser(page, who, { dateOfBirth: '1970-01-01' });
  say('the trading checks', trading);
  expect(trading.state).toBe('held');
  await signOutBrowser(page.context());
  const session = await api(who);
  for (const path of ['/api/bank/trpc/portfolio.summary', '/api/bank/trpc/cards.list', '/api/p2p/trpc/trades.contractEscrow?input=%7B%22asset%22%3A%22USDT%22%7D', '/api/v1/venue/agent-accounts/terms']) {
    const res = await session.get(path);
    say(`held ${path}`, `${code(res)} ${short(res)}`);
    expect(res.status).toBe(403);
  }
});
