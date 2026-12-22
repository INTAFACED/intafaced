import http from 'node:http';
import { installTestWallet } from '../real-app/test-wallet.mjs';
import { demoChain } from './chain.mjs';
import { DEMO_NOW, demoAnswer, demoPreferences } from './index.mjs';
import { demoWalletKey } from './seed.mjs';
import { walletAnswer, walletPath } from './wallet.mjs';

export const LOADING = '.loading, [aria-busy="true"], .room-loading';

export const DEMO_ROOMS = [
  { path: '/', signedIn: false },
  { path: '/home', signedIn: true },
  { path: '/trade', signedIn: false },
  { path: '/trade', signedIn: true },
  { path: '/trade/spot/PURR-USDC', signedIn: true },
  { path: '/trade/futures', signedIn: true },
  { path: '/money', signedIn: true },
  { path: '/money/move', signedIn: true },
  { path: '/wallet', signedIn: true },
  { path: '/uc/recharge', signedIn: true },
  { path: '/verification', signedIn: true },
  { path: '/trade/buy', signedIn: true },
  { path: '/trade/convert', signedIn: true },
  { path: '/fees', signedIn: true },
  { path: '/fees/my-tier', signedIn: true },
  { path: '/helpdetail?id=kb-deposit-trading', signedIn: true },
  { path: '/uc/safe/post-quantum', signedIn: true },
];

const TYPED_AMOUNTS = { '/money/move': '500' };

const DEMO_CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;

const NO_SESSION = { error: { message: 'No session.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } };

export function startDemoNode() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let call;
      try {
        call = JSON.parse(body);
      } catch {
        return void res.writeHead(400).end();
      }
      const answer = demoChain(call.method, call.params, { chainId: DEMO_CHAIN_ID, now: DEMO_NOW });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...answer }));
    });
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () =>
      ok({ url: `http://127.0.0.1:${server.address().port}/demo-node`, close: () => new Promise((done) => server.close(done)) }),
    );
  });
}

export async function prepareDemoPage(page, { signedIn, node, refusal, onUnanswered = () => {} }) {
  await page.clock.setFixedTime(new Date(DEMO_NOW));
  const preferences = demoPreferences();
  await page.route('**/api/**', (route) => {
    const r = route.request();
    const room = new URL(r.frame().url(), 'http://x').pathname;
    const told = demoAnswer(r.url(), r.method(), r.postData(), { signedIn, now: DEMO_NOW, preferences, room });
    const onWallet = signedIn && walletPath(room);
    const answer = (onWallet && walletAnswer(r.url(), r.method(), { now: DEMO_NOW, status: told })) || told;
    if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) });
    if (!signedIn && r.url().includes('/api/identity/trpc/auth.refresh'))
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify(NO_SESSION) });
    onUnanswered(`${r.method()} ${new URL(r.url()).pathname}`);
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(refusal) });
  });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011, reason: refusal.code }));
  if (signedIn && DEMO_CHAIN_ID && node)
    await installTestWallet(page, { chainId: DEMO_CHAIN_ID, name: 'Demo Wallet', privateKey: demoWalletKey(), rpcUrl: node });
}

export async function connectDemoWallet(page, { signedIn }) {
  if (!signedIn) return;
  await connectWallet(page);
  const amount = TYPED_AMOUNTS[new URL(page.url()).pathname];
  if (!amount) return;
  const entry = page.locator('[data-typed]');
  const asked = await entry.waitFor({ state: 'visible', timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  if (asked && (await entry.textContent()) === '0') await page.keyboard.type(amount);
}

async function connectWallet(page) {
  const connect = page.getByRole('button', { name: 'Connect Demo Wallet' }).first();
  if (walletPath(new URL(page.url()).pathname)) {
    const own = page.getByRole('button', { name: 'Connect the one I use' });
    await connect.or(own).first().waitFor({ state: 'visible', timeout: 30_000 });
    if (!(await connect.isVisible())) await own.click();
    return connectShown(page, connect);
  }
  const parts = page.getByTestId('perps-phone-tabs');
  const order = parts.getByRole('button', { name: 'Order', exact: true });
  const seen = await connect
    .or(order)
    .first()
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(
      () => true,
      () => false,
    );
  if (!seen) return;
  if ((await order.isVisible()) && !(await connect.isVisible())) {
    const landed = await parts
      .locator('button[aria-pressed="true"]')
      .first()
      .textContent({ timeout: 1_000 })
      .catch(() => null);
    await order.click();
    const asked = await connect.waitFor({ state: 'visible', timeout: 5_000 }).then(
      () => true,
      () => false,
    );
    if (asked) await connectShown(page, connect);
    const back = parts.getByRole('button', { name: landed?.trim() || 'Chart', exact: true });
    if (await back.isVisible()) await back.click();
    await page.mouse.move(-1, -1);
    return;
  }
  await connectShown(page, connect);
}

async function connectShown(page, connect) {
  await connect.evaluate((button) => {
    const boxes = [];
    for (let el = button.parentElement; el; el = el.parentElement) boxes.push([el, el.scrollTop, el.scrollLeft]);
    window.__demoScrolls = boxes;
  });
  if (await page.locator('.app-veil').count()) await connect.dispatchEvent('click');
  else await connect.click();
  const sheet = page.getByRole('button', { name: 'Continue in wallet' });
  if (await sheet.isVisible({ timeout: 1500 }).catch(() => false)) await sheet.click();
  await page.mouse.move(-1, -1);
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => {
    for (const [el, top, left] of window.__demoScrolls ?? []) if (el.isConnected) el.scrollTo(left, top);
    delete window.__demoScrolls;
  });
}
