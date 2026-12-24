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
  codeOnItsWay(page);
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
  // What the page asks again and again goes out as one question. Here each part is asked by itself, so that a test's own answer to an address counts.
  await page.route(/\/api\/v1\/together\?/, async (route) => {
    const asks = new URL(route.request().url()).searchParams.getAll('ask');
    const answers = await route
      .request()
      .frame()
      .evaluate(
        (all) =>
          Promise.all(
            all.map(async (one) => {
              const res = await fetch(one);
              return { status: res.status, body: await res.json() };
            }),
          ),
        asks,
      )
      .catch(() => null);
    return answers ? route.fulfill({ json: { answers } }) : route.abort();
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
  const door = await firstDrawn(page, connect, order);
  if (!door) return;
  if (door === order) {
    const landed = await parts
      .locator('button[aria-pressed="true"]')
      .first()
      .textContent({ timeout: 1_000 })
      .catch(() => null);
    await order.click();
    if (await firstDrawn(page, connect)) await connectShown(page, connect);
    const back = parts.getByRole('button', { name: landed?.trim() || 'Chart', exact: true });
    if (await back.isVisible()) await back.click();
    await page.mouse.move(-1, -1);
    return;
  }
  // The room can take its key away before it is pressed, as Home does once it knows the person has a wallet of their own.
  const pressed = await connectShown(page, connect, 5_000).then(
    () => true,
    () => false,
  );
  if (!pressed && (await firstDrawn(page, connect))) await connectShown(page, connect);
}

const CODE = new Set(['document', 'script', 'stylesheet']);
const watched = new WeakMap();

// The files of code this page has asked for and not received yet. Its data doesn't count: a trading desk asks for prices as
// long as it is open, so its network never falls silent.
function codeOnItsWay(page) {
  if (watched.has(page)) return watched.get(page);
  const files = new Set();
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) files.clear();
    if (CODE.has(r.resourceType())) files.add(r);
  });
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (r) => files.delete(r));
  watched.set(page, files);
  return files;
}

// The first of these the room draws, or null once it has been at rest without them for five seconds. On a busy runner a
// room can take longer than that to load, so the five seconds count only once its code is here and nothing shows as loading.
async function firstDrawn(page, ...wanted) {
  const code = codeOnItsWay(page);
  const any = wanted.reduce((all, one) => all.or(one)).first();
  const until = Date.now() + 45_000;
  for (let rest = 0; rest < 10 && Date.now() < until;) {
    const drawn = await any.waitFor({ state: 'visible', timeout: 500 }).then(
      () => true,
      () => false,
    );
    for (const one of wanted) if (drawn && (await one.isVisible())) return one;
    rest = !drawn && !code.size && !(await page.locator(LOADING).count()) ? rest + 1 : 0;
  }
  return null;
}

async function connectShown(page, connect, timeout) {
  await connect.evaluate(
    (button) => {
      const boxes = [];
      for (let el = button.parentElement; el; el = el.parentElement) boxes.push([el, el.scrollTop, el.scrollLeft]);
      window.__demoScrolls = boxes;
    },
    null,
    { timeout },
  );
  if (await page.locator('.app-veil').count()) await connect.dispatchEvent('click', undefined, { timeout });
  else await connect.click({ timeout });
  const sheet = page.getByRole('button', { name: 'Continue in wallet' });
  if (await sheet.isVisible({ timeout: 1500 }).catch(() => false)) await sheet.click();
  await page.mouse.move(-1, -1);
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => {
    for (const [el, top, left] of window.__demoScrolls ?? []) if (el.isConnected) el.scrollTo(left, top);
    delete window.__demoScrolls;
  });
}
