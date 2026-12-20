import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { parseChord } from './cdp-client.mjs';
import {
  MAIN_CDP_PORT,
  assertCheckoutGuard,
  bundleFreshness,
  checkoutSlug,
  deriveCheckoutEndpoints,
  detectCheckout,
} from './checkout-context.mjs';
import { BETA_36_SCREENS } from './beta-screens.mjs';
import {
  chromeArgs,
  evaluateScreenHealth,
  isBackendCall,
  parseCliArgs,
  runScreenAction,
  verifyScreensRefusal,
} from './control-intafaced.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

// Catches: two parallel worktree builders deriving the same CDP port, static serve port, or user-data-dir and corrupting each other's live browser sessions.
test('deriveCheckoutEndpoints isolates 10 parallel worktrees with zero CDP or profile collisions', () => {
  const cdpPorts = new Set();
  const servePorts = new Set();
  const profiles = new Set();
  for (let i = 0; i < 10; i += 1) {
    const ep = deriveCheckoutEndpoints(`/tmp/wt-builder-${i}`, { useCheckout: true, home: '/tmp/fake-home' });
    assert.notEqual(ep.cdpPort, MAIN_CDP_PORT);
    assert.ok(ep.cdpPort >= 9300 && ep.cdpPort < 10200, `cdpPort out of range: ${ep.cdpPort}`);
    assert.ok(ep.servePort >= 14701 && ep.servePort < 15600, `servePort out of range: ${ep.servePort}`);
    assert.equal(ep.slug, checkoutSlug(`/tmp/wt-builder-${i}`));
    cdpPorts.add(ep.cdpPort);
    servePorts.add(ep.servePort);
    profiles.add(ep.userDataDir);
  }
  assert.equal(cdpPorts.size, 10);
  assert.equal(servePorts.size, 10);
  assert.equal(profiles.size, 10);
});

// Catches: main-workspace verification accidentally drifting off CDP port 9222 or main's shared profile directory.
test('deriveCheckoutEndpoints uses main port 9222 only when useCheckout is false', () => {
  const ep = deriveCheckoutEndpoints('/tmp/main-repo', { useCheckout: false, home: '/tmp/fake-home' });
  assert.equal(ep.cdpPort, MAIN_CDP_PORT);
  assert.match(ep.userDataDir, /verify-cdp\/main\/profile$/);
});

// Catches: a worktree agent launching or connecting without --checkout and hijacking the operator's main browser session on port 9222.
test('assertCheckoutGuard refuses main-session collision from a worktree without --checkout or --cdp', () => {
  const refused = assertCheckoutGuard({ isWorktree: true, checkoutFlag: false, explicitCdp: null });
  assert.ok(refused && refused.includes('--checkout'));
  assert.equal(assertCheckoutGuard({ isWorktree: true, checkoutFlag: true, explicitCdp: null }), null);
  assert.equal(assertCheckoutGuard({ isWorktree: true, checkoutFlag: false, explicitCdp: 'http://127.0.0.1:9400' }), null);
  assert.equal(assertCheckoutGuard({ isWorktree: false, checkoutFlag: false, explicitCdp: null }), null);
});

// Catches: doctor failing to detect worktree git metadata or bundle staleness on a real checkout.
test('detectCheckout and bundleFreshness return structured state for repo root', () => {
  const ctx = detectCheckout(REPO_ROOT);
  assert.equal(ctx.hasGit, true);
  const freshness = bundleFreshness(REPO_ROOT);
  assert.equal(typeof freshness.built, 'boolean');
  assert.equal(typeof freshness.fresh, 'boolean');
});

// Catches: CLI option parsing dropping --checkout/--role/--exact or chord parsing sending wrong modifier bitmasks to CDP Input.dispatchKeyEvent.
test('parseCliArgs and parseChord handle CDP commands and keyboard chords', () => {
  const parsed = parseCliArgs(['--checkout', '--json', 'aria-click', 'Sign', 'in', '--role', 'button', '--exact']);
  assert.equal(parsed.command, 'aria-click');
  assert.deepEqual(parsed.args, ['Sign', 'in']);
  assert.equal(parsed.flags.checkout, true);
  assert.equal(parsed.flags.json, true);
  assert.equal(parsed.flags.role, 'button');
  assert.equal(parsed.flags.exact, true);

  const chord = parseChord('Meta+Shift+KeyK');
  assert.equal(chord.modifiers, 4 | 8);
  assert.equal(chord.code, 'KeyK');
  assert.equal(chord.key, 'K');

  const enter = parseChord('Enter');
  assert.equal(enter.windowsVirtualKeyCode, 13);
  assert.equal(enter.modifiers, 0);

  const sweep = parseCliArgs(['--checkout', '--serve', '--viewport', '390x844', '--filter', 'home,money', 'verify-screens', '--json']);
  assert.equal(sweep.command, 'verify-screens');
  assert.equal(sweep.flags.checkout, true);
  assert.equal(sweep.flags.serve, true);
  assert.equal(sweep.flags.viewport, '390x844');
  assert.equal(sweep.flags.filter, 'home,money');
  assert.equal(sweep.flags.json, true);
});

// Catches: verify-screens health evaluation missing blank renders, uncaught errors, NaN/undefined tokens, or horizontal overflow.
test('evaluateScreenHealth flags real UI crashes, invalid values, and overflow while passing healthy screens', () => {
  assert.deepEqual(
    evaluateScreenHealth({
      bodyText: 'INTAFACED Markets BTC-USDT 100,000.00 Buy Sell Orderbook',
      scrollWidth: 390,
      innerWidth: 390,
      uncaughtExceptions: [],
    }),
    [],
  );
  const bad = evaluateScreenHealth({
    bodyText: 'Price: NaN Something went wrong',
    scrollWidth: 430,
    innerWidth: 390,
    uncaughtExceptions: ['TypeError: cannot read property'],
  });
  assert.equal(bad.length, 4);
});

// Catches: Chrome dying at start on the linux box (kernel.apparmor_restrict_unprivileged_userns=1: "FATAL credentials.cc:131
// Permission denied"), so the CDP port never opens and no screen is driven (project-state#4861).
test('chromeArgs runs Chrome without its own sandbox on linux only, as Playwright does', () => {
  const endpoints = { cdpPort: 9460, userDataDir: '/tmp/p' };
  const viewport = { width: 390, height: 844 };
  assert.ok(chromeArgs({ endpoints, viewport, baseUrl: 'http://x', platform: 'linux' }).includes('--no-sandbox'));
  assert.ok(!chromeArgs({ endpoints, viewport, baseUrl: 'http://x', platform: 'darwin' }).includes('--no-sandbox'));
});

// Catches: a screen passing while its back end is down or the person is signed out: the --serve stub answered every /api
// and /ws call with 503 and all 36 screens passed as signed-out shells (project-state#4861 re-read, 13 Dec).
test('evaluateScreenHealth fails 5xx, failed and refused /api and /ws calls, error states and signed-out states', () => {
  const text = 'INTAFACED Money Total balance 1,000.00 USDT TEST';
  const ok = { bodyText: text, scrollWidth: 1440, innerWidth: 1440, signedIn: true, landedPath: '/money' };
  assert.deepEqual(
    evaluateScreenHealth({
      ...ok,
      calls: [
        { url: 'http://h/api/v1/balances', status: 200 },
        { url: 'ws://h/ws', ws: true, status: 101 },
      ],
    }),
    [],
  );
  const stub = evaluateScreenHealth({ ...ok, calls: [{ url: 'http://h/api/identity/trpc/auth.refresh', method: 'POST', status: 503 }] });
  assert.match(stub.join(), /api call failed: POST \/api\/identity\/trpc\/auth\.refresh -> 503/);
  assert.match(
    evaluateScreenHealth({ ...ok, calls: [{ url: 'http://h/api/v1/x', error: 'net::ERR_CONNECTION_REFUSED' }] }).join(),
    /ERR_CONNECTION_REFUSED/,
  );
  assert.match(
    evaluateScreenHealth({ ...ok, calls: [{ url: 'ws://h/ws', ws: true, status: 503 }] }).join(),
    /ws call failed: GET \/ws -> 503/,
  );
  assert.match(evaluateScreenHealth({ ...ok, calls: [{ url: 'http://h/api/v1/me', status: 401 }] }).join(), /-> 401/);
  assert.deepEqual(evaluateScreenHealth({ ...ok, signedIn: false, calls: [{ url: 'http://h/api/v1/me', status: 401 }] }), []);
  assert.match(
    evaluateScreenHealth({ ...ok, bodyText: `${text} Couldn’t load your balance` }).join(),
    /error state shown: "Couldn’t load your balance/,
  );
  assert.match(evaluateScreenHealth({ ...ok, bodyText: `${text} Sign in to continue` }).join(), /signed-out state/);
  assert.match(evaluateScreenHealth({ ...ok, landedPath: '/login?returnTo=%2Fmoney' }).join(), /way-in sheet/);
  assert.match(evaluateScreenHealth({ ...ok, signInControls: 2 }).join(), /signed-out bar/);
  assert.deepEqual(evaluateScreenHealth({ ...ok, signedIn: false, signInControls: 2, landedPath: '/login' }), []);
  assert.equal(isBackendCall('http://127.0.0.1:3210/ws?x=1'), true);
  assert.equal(isBackendCall('http://127.0.0.1:3210/wallet'), false);
});

// Catches: verify-screens counting screens against the --serve 503 stub, a --url of anything, or no stack at all.
test('verifyScreensRefusal lets verify-screens drive only this checkout’s own live stack', () => {
  const owned = { owned: true, slot: 1, customerUrl: 'http://127.0.0.1:4210', otherLiveSlots: [3] };
  const none = { owned: false, slot: null, customerUrl: null, otherLiveSlots: [3] };
  assert.match(verifyScreensRefusal({ flags: { serve: true }, stack: owned, session: null }), /--serve answers every \/api/);
  assert.match(verifyScreensRefusal({ flags: { url: 'http://elsewhere' }, stack: owned, session: null }), /not --url/);
  assert.match(verifyScreensRefusal({ flags: {}, stack: none, session: null }), /owns no live stack slot \(other live slots: 3\)/);
  assert.match(verifyScreensRefusal({ flags: {}, stack: owned, session: { baseUrl: 'http://127.0.0.1:15445' } }), /Run cleanup/);
  assert.equal(verifyScreensRefusal({ flags: {}, stack: owned, session: null }), null);
  assert.equal(verifyScreensRefusal({ flags: {}, stack: owned, session: { baseUrl: owned.customerUrl } }), null);
});

// Catches: verify-screens failing a screen for the owner's blank developer-portal setting (svc-trade answers 503 with its
// typed trade.developer_*_unset code and the page shows "Not published", as the floor requires), or that pass widening to
// any other 503, an untyped one or Edge's screening refusal (run 49134069410, /developers).
test('evaluateScreenHealth passes only the typed refusal of an unpublished developer-portal setting', () => {
  const at = (status, code) => ({ url: 'http://127.0.0.1:3210/api/trade/developer-portal/bot-policy', method: 'GET', status, code });
  const health = (call) => evaluateScreenHealth({ bodyText: 'Developers Bot policy Not published', calls: [call], signedIn: true });
  assert.deepEqual(health(at(503, 'trade.developer_bot_policy_unset')), []);
  assert.equal(health(at(503, null)).length, 1);
  assert.equal(health(at(503, 'trade.unavailable')).length, 1);
  assert.equal(health(at(503, 'edge.screening_unset')).length, 1);
  assert.equal(health(at(500, 'trade.developer_bot_policy_unset')).length, 1);
});

// Catches: the search screen passing with its box never opened, as it did on 18 Dec 2026, and the key press itself throwing (#16235).
test('the search screen passes only when its key opens the box', async () => {
  const { action } = BETA_36_SCREENS.find((screen) => screen.id === 'search-overlay');
  const page = (keyWorks) => {
    let open = false;
    const keys = [];
    const send = async (method, params) => {
      if (method === 'Input.dispatchKeyEvent') {
        keys.push([params.type, params.key, params.modifiers]);
        open = keyWorks;
      }
      if (method !== 'Runtime.evaluate') return {};
      if (params.expression.includes('__verifyQuietObserver'))
        return { result: { value: { ready: 'complete', busy: false, quietFor: 1e6 } } };
      return { result: { value: params.expression.includes(JSON.stringify(action.opens)) ? open : true } };
    };
    return { keys, client: { send, on: () => () => {} } };
  };
  const works = page(true);
  assert.equal(await runScreenAction(works.client, action), null);
  assert.deepEqual(works.keys, [
    ['rawKeyDown', 'k', 2],
    ['keyUp', 'k', 2],
  ]);
  assert.match(await runScreenAction(page(false).client, action, { opensMs: 0 }), /Control\+KeyK opened nothing/);
});

// Catches: the whole phone run ending with no report because the page was read before it had a root element, as on 19 Dec 2026.
test('a page with no root element yet is waited for, not a crash', async () => {
  const roots = [null, {}];
  const window = {};
  let now = 0;
  const send = async (method, params) => {
    if (method !== 'Runtime.evaluate') return {};
    if (!params.expression.includes('__verifyQuietObserver')) return { result: { value: true } };
    const documentElement = roots.length > 1 ? roots.shift() : roots[0];
    const observe = (node) => assert.ok(node, "Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.");
    const page = {
      document: { documentElement, readyState: 'complete', querySelector: () => null },
      window,
      performance: { now: () => (now += 1000) },
      MutationObserver: class {
        observe = observe;
      },
    };
    return { result: { value: runInNewContext(params.expression, page) } };
  };
  const action = { chord: 'Control+KeyK', ready: 'button', opens: 'dialog' };
  assert.equal(await runScreenAction({ send, on: () => () => {} }, action), null);
  assert.equal(roots.length, 1);
});
