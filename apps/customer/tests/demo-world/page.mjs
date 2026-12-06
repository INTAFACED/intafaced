/**
 * ONE PAGE ON THE DEMO WORLD, set up the same way for `pnpm shots` (tooling/shots/shots.mjs) and for the look gate's
 * venue-on rooms (tooling/ci/look-gate/look-gate.mjs): the clock at the recording's time, every /api call answered by
 * the demo world (index.mjs) or refused, no socket, and signed in, the seeded trader's TEST browser wallet reading its
 * network from the demo chain (chain.mjs) on a loopback node. So the pictures a person judges and the pictures the gate
 * judges are drawn on one world, with the venue on as the beta runs it.
 */
import http from 'node:http';
import { installTestWallet } from '../real-app/test-wallet.mjs';
import { demoChain } from './chain.mjs';
import { DEMO_NOW, demoAnswer } from './index.mjs';
import { demoWalletKey } from './seed.mjs';

/**
 * What a page still loading draws, which the look gate and `pnpm shots` wait out before they shoot: a lazy room's
 * loading line, a region marked busy, and the app's "Opening room…" panel (apps/customer/src/app/RoomLoading.tsx),
 * drawn under the app's bar while the session restores or a room's code loads, so a signed-out room such as /reg is
 * not shot as that panel under a signed-in bar.
 */
export const LOADING = '.loading, [aria-busy="true"], .room-loading';

/** The key rooms, each signed out or in: what `pnpm shots` draws and the look gate judges venue-on. */
export const DEMO_ROOMS = [
  { path: '/', signedIn: false },
  { path: '/home', signedIn: true },
  { path: '/trade', signedIn: false },
  { path: '/trade', signedIn: true },
  { path: '/trade/spot/PURR-USDC', signedIn: true },
  { path: '/trade/futures', signedIn: true },
  // The desk's old address, which /trade/futures opens too: it stays while main's look gate self-test names it, since
  // CI runs main's gate against this list.
  { path: '/trade/perps', signedIn: true },
  { path: '/money', signedIn: true },
  { path: '/uc/recharge', signedIn: true },
  { path: '/verification', signedIn: true },
  { path: '/trade/convert', signedIn: true },
];

/** The venue's network, which the seeded trader's browser wallet is on (null when the recording names none). */
const DEMO_CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true })?.json?.chainId ?? null;

const NO_SESSION = { error: { message: 'No session.', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } };

/**
 * The demo chain's node on loopback (an ephemeral port), where the TEST wallet reads its network: the wallet reads from
 * outside the page, so a page route can't answer it. `{ url, close }`.
 */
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

/**
 * Sets `page` on the demo world before it opens a room: the frozen clock, the answers, and signed in, the TEST wallet on
 * `node` (startDemoNode's url). A call the world has no answer for is passed to `onUnanswered` and refused with
 * `refusal`; signed out, the session check is refused as identity refuses it with no session (401), so the app draws its
 * signed-out page instead of waiting on an answer that never comes.
 */
const PREFERENCES = /\/api\/identity\/trpc\/preferences\.(get|set)$/;

/**
 * The signed-in person's preferences on one page, kept as svc-identity keeps them: a write is stored when it names the
 * version it read (compare-and-set) and refused as a version conflict otherwise, and a read answers what was stored. A
 * namespace never written here answers as the demo world does (#13830: a desk layout opened from a preset is saved).
 */
function keptPreferences() {
  const held = new Map();
  const read = (namespace) => held.get(namespace) ?? { namespace, version: 0, value: null };
  return (href, method, body) => {
    const url = new URL(href, 'http://x');
    const call = PREFERENCES.exec(url.pathname)?.[1];
    if (call === 'get' && method === 'GET') {
      const namespace = JSON.parse(url.searchParams.get('input') ?? '{}')?.namespace;
      return held.has(namespace) ? { status: 200, json: { result: { data: held.get(namespace) } } } : null;
    }
    if (call !== 'set' || method !== 'POST') return null;
    const input = JSON.parse(body ?? '{}');
    if (typeof input.namespace !== 'string' || typeof input.ifVersion !== 'number') return null;
    const now = read(input.namespace);
    if (now.version !== input.ifVersion)
      return {
        status: 409,
        json: { error: { message: 'preferences.version_conflict', code: -32009, data: { code: 'CONFLICT', httpStatus: 409 } } },
      };
    const stored = { namespace: input.namespace, version: now.version + 1, value: input.value ?? null };
    held.set(input.namespace, stored);
    return { status: 200, json: { result: { data: { ...stored, outcome: 'stored' } } } };
  };
}

export async function prepareDemoPage(page, { signedIn, node, refusal, onUnanswered = () => {} }) {
  await page.clock.setFixedTime(new Date(DEMO_NOW));
  const kept = signedIn ? keptPreferences() : null;
  await page.route('**/api/**', (route) => {
    const r = route.request();
    const answer =
      kept?.(r.url(), r.method(), r.postData()) ?? demoAnswer(r.url(), r.method(), r.postData(), { signedIn, now: DEMO_NOW });
    if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) });
    if (!signedIn && r.url().includes('/api/identity/trpc/auth.refresh'))
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify(NO_SESSION) });
    onUnanswered(`${r.method()} ${new URL(r.url()).pathname}`);
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(refusal) });
  });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011, reason: refusal.code }));
  if (signedIn && DEMO_CHAIN_ID && node)
    await installTestWallet(page, { chainId: DEMO_CHAIN_ID, privateKey: demoWalletKey(), rpcUrl: node });
}

/**
 * Signed in, once the room has loaded: connects the TEST wallet where the room asks, as the seeded trader would. On a
 * phone the perp desk shows one part at a time and its order ticket, which asks, is on the Order part: the connect opens
 * that part, connects, and shows again the part the desk landed on.
 */
export async function connectDemoWallet(page, { signedIn }) {
  if (!signedIn) return;
  const connect = page.getByRole('button', { name: 'Connect TEST Wallet' }).first();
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
  if (!(await connect.isVisible())) {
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
    // Connecting changes the parts (the account's first step leaves the Chart part), so the part is found again by name.
    const back = parts.getByRole('button', { name: landed?.trim() || 'Chart', exact: true });
    if (await back.isVisible()) await back.click();
    await page.mouse.move(-1, -1);
    return;
  }
  await connectShown(page, connect);
}

/** Connects with the Connect TEST Wallet key on screen. */
async function connectShown(page, connect) {
  // The click scrolls the button into view first, inside whatever panel holds it: a trader who connected earlier lands
  // with every panel at its start, so each box the click scrolled is put back where it was.
  await connect.evaluate((button) => {
    const boxes = [];
    for (let el = button.parentElement; el; el = el.parentElement) boxes.push([el, el.scrollTop, el.scrollLeft]);
    window.__demoScrolls = boxes;
  });
  await connect.click();
  const sheet = page.getByRole('button', { name: 'Continue in wallet' });
  if (await sheet.isVisible({ timeout: 1500 }).catch(() => false)) await sheet.click();
  // The pointer off the page before the room fills in: a chart drawn under where the click left it is hovered, and its
  // axis plus stays at that price once the pointer leaves.
  await page.mouse.move(-1, -1);
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => {
    for (const [el, top, left] of window.__demoScrolls ?? []) if (el.isConnected) el.scrollTo(left, top);
    delete window.__demoScrolls;
  });
}
