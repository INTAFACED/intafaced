import { createHash } from 'node:crypto';
import { createPublicClient, erc20Abi, http, keccak256, toHex } from 'viem';
import { GATE_URL } from '../../../../tooling/scripts/local-test-facts.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { expect, test as journeyTest } from './journey.mjs';
import { api, fromUnits, ORIGIN, restartWithSetting, stackUrl, toUnits } from './stack.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { connectWhenAsked, openMoneyBreakdown } from './dex.mjs';
import { shownStamp } from './clock.mjs';
import { confirmWithin, deskPace, WEIGHT_WINDOW_MS, weightWaitMs } from './venue-minute.mjs';
import { HL_TRADER_KEY_ENV, HyperliquidFileError, hlLiveKey, hyperliquidFileRun } from './hl-file-run.mjs';
import { answersOf, asksOf } from './gathered.mjs';

// What the venue journeys (J-derivatives-01-venue; J-cex-spot-01 had one until its own file covered its venue steps) share: svc-trade's user-venue door switched on
// for one file and off after it, the stack's LOCAL TEST venue simulator (tooling/scripts/local-test-venue.mjs) reached
// on loopback for its TEST controls and as the other TEST trader, and the desk opened with the browser TEST wallet.
// Every figure the TEST venue reports is TEST.

/** The stack's TEST venue (local-test-stack.mjs PORTS['test-venue']). */
export const TEST_VENUE = stackUrl('test-venue');
/** The setting that points svc-trade's door at it (tooling/scripts/local-stack-services/trade.mjs). */
const SWITCH = 'LOCAL_STACK_USER_VENUE';
/** Whether the TEST venue refuses what Hyperliquid does not offer; on unless a file says otherwise. */
const STRICT = 'LOCAL_STACK_VENUE_SIM_STRICT';
/** The settings that start the simulator, which says how much of its minute is spent; no other venue server has that address. */
const SIMULATED = new Set(['on', 'two']);
/** Whether this file runs against the simulator. */
let onSimulator = false;

/**
 * The walks of the new front ask the exchange itself what happened and keep no recording. Then the page reads the exchange from the
 * person's own browser, as it does for people: behind a recorder every one of its questions goes through our server, which has to share
 * what one address may ask between all of them.
 */
const keepsNoRecording = (recording) => (recording ?? '').startsWith('next-');

/**
 * Turns the door on for this file and always off after it, so every other file in the shard sees the door off. Trade's
 * restart with the setting on also starts the TEST venue (local-test-stack.mjs `cmdStart`); off, the venue may keep
 * running, and trade no longer points at it. A worker that exits before afterAll (an uncaught error, process.exit)
 * switches the door off on its way out, so the next file in the shard does not start with it on. A worker killed outright
 * (SIGKILL, out of memory) runs no handler, so that case is not covered.
 *
 * `{ strict: false }` starts the TEST venue without the limits of the real one (local-test-venue.mjs `strict`), for a file
 * whose steps were written on it. Every other file keeps them. It holds for the whole file, so a restart in it keeps the
 * venue it started.
 */
export function venueForThisFile(test, value = 'on', { recording = null, trader = null, strict = true } = {}) {
  let on = false;
  const strictBefore = process.env[STRICT];
  const strictBack = () => {
    if (strictBefore === undefined) delete process.env[STRICT];
    else process.env[STRICT] = strictBefore;
  };
  const hl = hyperliquidFileSettings(value, recording, trader);
  const readsItself = value === 'hl-testnet' && keepsNoRecording(recording);
  const offOnExit = () => {
    if (!on) return;
    on = false;
    try {
      restartWithSetting('trade', SWITCH, 'off');
    } catch {
      /* the worker is exiting: a failed switch-off has no one left to report to */
    }
  };
  test.beforeAll(() => {
    test.setTimeout(240_000);
    on = true;
    process.once('exit', offOnExit);
    if (!strict) process.env[STRICT] = 'off';
    // `on` is the one TEST venue; `two` adds the second (J-derivatives-28), started and stopped the same way.
    // `hl-recorded` and `hl-testnet` are Hyperliquid's test network, replayed from this file's recording or live and
    // recorded into it, for the address the file's wallet signs as.
    withSettings(hl, () => restartWithSetting('trade', SWITCH, value));
    // The page may then reach the test network, which its own server says in the page's policy.
    if (readsItself) restartWithSetting('customer', SWITCH, value);
    onSimulator = SIMULATED.has(value);
  });
  test.afterAll(async () => {
    test.setTimeout(240_000);
    // A replayed file fails on every request its recording had no answer for, by its key, even one no step checked,
    // except a read about an account the stack held before this file did anything (`otherAccount`, recorded.ts
    // ReplayMiss): the service still reconciles it, and the replay refuses it too. Read before the switch-off and
    // checked after it, so a miss never leaves the door on for the next file.
    const all = value === 'hl-recorded' ? (await venueOk(TEST_VENUE, '/replay/misses')).misses : [];
    const misses = all.filter((miss) => miss.otherAccount !== true);
    strictBack();
    restartWithSetting('trade', SWITCH, 'off');
    on = false;
    process.off('exit', offOnExit);
    // A live file's recording is written here, once trade asks the venue nothing more: writing it holds up every answer, and the venue may run on after the last file.
    if (readsItself) restartWithSetting('customer', SWITCH, 'off');
    else if (value === 'hl-testnet') await venueOk(TEST_VENUE, '/recording/save', {});
    expect(misses, 'requests the Hyperliquid recording has no answer for').toEqual([]);
  });
}

/** The funded test-network wallet an `hl-testnet` file signs with (hl-file-run.mjs `hlLiveKey`). Never printed. */
const hlLiveTrader = (env = process.env) => privateKeyToAccount(hlLiveKey(env));

/**
 * A venue file that opts in to Hyperliquid's test network under its recording's name (hl-file-run.mjs
 * `hyperliquidFileRun`): live on main's daily run (.github/workflows/hl-venue-daily.yml finds the files that call this),
 * replayed strictly from its recording everywhere else, and on the TEST venue simulator until its first recording lands.
 * Returns `{ kind, key, trader, settings }`: the wallet key the file signs with, null on the simulator (the file keeps its
 * own), and the settings the venue was started with. A file that restarts another service while the venue is on gives
 * that restart `settings` too: without them the stack starts the venue again as another one, with no recording.
 */
export function hyperliquidForThisFile(test, recording) {
  const run = hyperliquidFileRun(recording);
  if (run.kind === 'on') {
    venueForThisFile(test, 'on');
    test.beforeAll(() => {
      console.warn(
        `hl_recording_pending: no Hyperliquid recording "${recording}" yet, so this file runs on the TEST venue simulator until its recording is committed from the daily run`,
      );
    });
  } else venueForThisFile(test, run.kind, { recording, trader: run.trader });
  return { ...run, settings: { [SWITCH]: run.kind, ...hyperliquidFileSettings(run.kind, recording, run.trader) } };
}

/**
 * The settings a Hyperliquid file restarts trade with (local-test-venue.mjs `hlSource`): its recording's name and the
 * address its wallet signs as. Null on the simulator. A Hyperliquid file must name both.
 */
function hyperliquidFileSettings(value, recording, trader) {
  if (value !== 'hl-recorded' && value !== 'hl-testnet') return null;
  if (!recording || !trader)
    throw new HyperliquidFileError(
      'hl_file_unnamed',
      `venueForThisFile(${value}) needs { recording, trader }: the recording's name and the wallet address`,
    );
  // Live, the file signs with the funded test-network wallet: no key refuses by name, and the trader must be its address.
  if (value === 'hl-testnet' && hlLiveTrader().address.toLowerCase() !== trader.toLowerCase())
    throw new HyperliquidFileError('hl_live_trader_mismatch', `hl-testnet records for ${HL_TRADER_KEY_ENV}'s address, not ${trader}`);
  if (value === 'hl-testnet' && keepsNoRecording(recording)) return { LOCAL_STACK_HL_RECORDING: '', LOCAL_STACK_HL_TRADER: '' };
  return { LOCAL_STACK_HL_RECORDING: recording, LOCAL_STACK_HL_TRADER: trader.toLowerCase() };
}

/** `fn` with each setting in the environment, each put back after. */
function withSettings(settings, fn) {
  const saved = Object.fromEntries(Object.keys(settings ?? {}).map((k) => [k, process.env[k]]));
  Object.assign(process.env, settings ?? {});
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** One call to the TEST venue: its JSON answer and status. Amounts travel as decimal strings. */
export async function testVenue(path, body) {
  return testVenueAt(TEST_VENUE, path, body);
}

/** The deposit route the TEST venue itself publishes: its chain, token, address, asset, minimum and warning. */
export async function venueDepositRoute() {
  const res = await testVenue('/venue');
  if (res.status !== 200 || !res.body?.deposit) throw new Error(`the TEST venue publishes no deposit route (${res.status})`);
  return res.body.deposit;
}

/**
 * A read sent again once when the keep-alive socket it went out on had already been closed by the venue
 * (`SocketError: other side closed`, as after a stack restart left the connection idle). Only a GET: it changes
 * nothing, so sending it twice can't double anything. A write is never sent again here.
 */
async function venueFetch(url, init) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (init.method !== 'GET' || err?.cause?.code !== 'UND_ERR_SOCKET') throw err;
    return fetch(url, init);
  }
}

/** The stack's second TEST venue (local-test-stack.mjs PORTS['test-venue-b']), on with LOCAL_STACK_USER_VENUE=two. */
export const TEST_VENUE_B = stackUrl('test-venue-b');

/** A TEST venue's id and name, by its base URL, with the base it was read at. */
export async function testVenueInfoAt(base) {
  const { status, body } = await testVenueAt(base, '/venue');
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  expect(body.label).toBe('TEST');
  return { id: body.venue.id, displayName: body.venue.displayName, base };
}

/**
 * A journey prices its orders from its own `/best-prices` read, so on Hyperliquid that read is marked as the journey's
 * (packages/venue-hyperliquid/src/journey-read.ts, `JOURNEY_READ_HEADER`): recorded live as the answer it got, and
 * answered so again in a replay, not with the last book its epoch recorded. The simulator ignores the mark.
 */
const JOURNEY_READS = new Set(['/best-prices']);

/**
 * The journey's own calls name the test runner as their caller (packages/venue-sim `WEIGHT_CALLER_HEADER`), so the TEST
 * venue charges their weight to the runner's budget, as Hyperliquid limits another caller on its own: a record read
 * never meets the minute the app's services spent.
 */
const JOURNEY_CALLER = { 'x-test-venue-caller': 'journey' };

/**
 * On Hyperliquid's live test network the box's venue server weighs every read against the one address's minute
 * (packages/venue-hyperliquid budget.ts): a read that names no lane is background, and the desk's watches, posters and
 * recons spend that share. The journey waits on its own reads as a person waits on the desk, so they go in the person
 * lane (`VENUE_LANE_HEADER`, venue-contracts), counted against the account they read, never refused because the
 * box's background share is spent. The simulator ignores the lane.
 */
const JOURNEY_LANE = { 'x-venue-lane': 'person' };

/**
 * Live only: the box's venue server refuses a read when its minute of Hyperliquid weight is spent (packages/venue-hyperliquid
 * budget.ts) and says how long until it is not. The journey's own read is not the step under test, so it waits that long, as a
 * person waits on the desk, and asks once more; at most `WEIGHT_RETRIES` times, never past one weight window each.
 */
const WEIGHT_RETRIES = 3;

/** One call to either TEST venue by its base URL. */
export async function testVenueAt(base, path, body) {
  for (let tries = 0; ; tries += 1) {
    const out = await testVenueOnce(base, path, body);
    const waitMs = weightWaitMs(out.status, out.body);
    if (waitMs === null || tries >= WEIGHT_RETRIES) return out;
    const refusedAt = Date.now();
    await expect
      .poll(() => Date.now(), { timeout: waitMs + 15_000, intervals: [1_000], message: "the box's venue weight refusal has passed" })
      .toBeGreaterThan(refusedAt + waitMs);
  }
}

async function testVenueOnce(base, path, body) {
  const res = await venueFetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...JOURNEY_CALLER,
      ...JOURNEY_LANE,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(JOURNEY_READS.has(path) ? { 'x-hl-journey-read': '1' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** One call to either TEST venue that must answer 200: its JSON answer (a refusal fails the step with its words). */
async function venueOk(base, path, body) {
  const { status, body: out } = await testVenueAt(base, path, body);
  expect(status, JSON.stringify(out).slice(0, 300)).toBe(200);
  return out;
}

/** The venue's id and the chain its signatures name. */
export async function venueInfo() {
  const { status, body } = await testVenue('/venue');
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.label).toBe('TEST');
  return { id: body.venue.id, chainId: body.chainId, displayName: body.venue.displayName };
}

export const venueAccount = async (owner) => ({ venueId: (await venueInfo()).id, owner: owner.toLowerCase(), subAccount: null });

/**
 * The venue's own record for `owner`, read directly (what the desk must equal). `base` is the TEST venue read: the
 * first by default, or TEST_VENUE_B for a journey that routes across both. `subAccount` reads one of the owner's
 * sub-accounts instead of the main account.
 */
export async function venueRecord(owner, path, extra = {}, base = TEST_VENUE, subAccount = null) {
  const at = await testVenueAt(base, '/venue');
  expect(at.status, JSON.stringify(at.body)).toBe(200);
  expect(at.body.label).toBe('TEST');
  const account = { venueId: at.body.venue.id, owner: owner.toLowerCase(), subAccount };
  const { status, body } = await testVenueAt(base, path, { account, ...extra });
  expect(status, JSON.stringify(body)).toBe(200);
  return body;
}

/**
 * TEST funding of a venue account by its TEST deposit control, keyed by a chain-transfer-shaped reference
 * (`<chainId>:<txHash>:<logIndex>`), so a replay of the same reference credits nothing.
 */
export async function testDeposit(owner, asset, amount, depositRef) {
  const { status, body } = await testVenue('/test/deposit', { account: await venueAccount(owner), asset, amount, depositRef });
  expect(status, JSON.stringify(body)).toBe(200);
  return body.credited;
}

/** A TEST key for another TEST trader, derived from a public name: it holds nothing outside the TEST venue's memory. */
export const otherTraderKey = (name) => privateKeyToAccount(otherTraderSecret(name));
/** That key itself, for a browser TEST wallet whose account was made ready by `otherTraderRun` before its person came to the desk. */
export const otherTraderSecret = (name) => keccak256(toHex(`intafaced TEST venue journey trader ${name}`));

/** The other TEST trader signs and sends one action on the TEST venue directly, as an outside participant would. */
export async function otherTraderRun(name, intent) {
  const key = otherTraderKey(name);
  const owner = key.address.toLowerCase();
  const account = await venueAccount(owner);
  const signer = { role: 'owner', address: owner };
  const prepared = await testVenue('/prepare', { account, signer, intent });
  expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
  const typed = prepared.body.typedData;
  const signature = await key.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  const sent = await testVenue('/submit', {
    prepared: prepared.body,
    signature: { digest: prepared.body.digest, signature, signedBy: owner },
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body;
}

/** The plain-words sheet that comes before every wallet prompt, answered: the wallet is then asked. */
export async function continueInWallet(page) {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign', exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Continue in wallet', exact: true }).click();
  await expect(sheet).toHaveCount(0);
}

/**
 * Presses a key in one of the desk's lists as a person does. Where another row stood a moment ago the desk does nothing and says so
 * (features/trade/venue/still-rows.tsx); only on those words is the key pressed again, once they are gone. So nothing is sent twice.
 */
export async function pressInList(page, key, options) {
  const refused = page.getByTestId('list-press-refused');
  for (let tries = 0; tries < 3; tries++) {
    await key.click(options);
    const said = await refused.waitFor({ state: 'visible', timeout: 1_000 }).then(
      () => true,
      () => false,
    );
    if (!said) return;
    await expect(refused).toHaveText('The list just moved, so this press did nothing. Press again.');
    await expect(refused).toHaveCount(0, { timeout: 10_000 });
  }
  throw new Error('the desk refused three presses on a list that stood still');
}

/**
 * Opens (or refreshes) svc-protocol's signed venue-wallet connection for `who` and `privateKey`, as `/wallet/venue`
 * does, without visiting that room (whose balance and deposit reads are outside a desk file's Hyperliquid recording).
 * Required before signed venue actions whenever svc-trade enforces its venue-wallet connection gate (`hl-testnet`).
 */
export async function connectVenueWallet(who, privateKey) {
  const signer = privateKeyToAccount(privateKey);
  const session = await api(who);
  const challenged = await session.post('/api/protocol/trpc/venueWallet.challenge', { address: signer.address, origin: ORIGIN });
  expect(challenged.status, JSON.stringify(challenged.body).slice(0, 400)).toBe(200);
  const { challenge, message } = challenged.body.result.data;
  const signature = await signer.signMessage({ message });
  const opened = await session.post('/api/protocol/trpc/venueWallet.open', { challenge, signature });
  expect(opened.status, JSON.stringify(opened.body).slice(0, 400)).toBe(200);
  return opened.body.result.data;
}

/**
 * Signs in, installs the browser TEST wallet with this run's key on the venue's chain, opens `path` in venue mode and
 * connects the wallet. Returns the wallet (its signature requests are counted).
 */
export async function openVenueDesk(page, who, path, privateKey) {
  const { chainId } = await venueInfo();
  const wallet = await installTestWallet(page, { chainId, privateKey });
  // By way of a page that asks the venue nothing: Home asks for prices that no desk's recording holds, so a slow step past it failed a replay.
  await signIn(page, who, '/verification');
  await testVenueMinuteHasRoom();
  await page.goto(path);
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Connect TEST Wallet', exact: true }).click();
  await expect(page.getByTestId('venue-wallet-address')).toHaveText(wallet.address);
  return wallet;
}

/**
 * Live only, once per worker before any write: the new perp desk opened with the wallet, every watchlist cell brought on
 * screen, and left until it has asked the venue nothing new for 12 seconds, so the recording holds what every replay of
 * that desk asks. The account's value and order history are asked for outright: a closed panel reads neither.
 */
export function recordPerpDesk(test, venue, run, path) {
  if (venue.kind !== 'hl-testnet') return;
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const began = Date.now();
    const { account } = run.read();
    const me = await api(account);
    doorOk(await me.get(`/api/v1/venue/account-history?owner=${venue.trader}&range=day`));
    doorOk(await me.get(`/api/v1/venue/orders/history?owner=${venue.trader}`));
    const page = await browser.newPage();
    try {
      const asked = new Set();
      let newest = Date.now();
      page.on('request', (r) => {
        const { pathname, search } = new URL(r.url());
        const read = `${pathname}${search.replace(/\d{10,}/g, '')}`;
        if (!pathname.startsWith('/api/v1/venue/') || asked.has(read)) return;
        asked.add(read);
        newest = Date.now();
      });
      await openVenueDesk(page, account, path, venue.key);
      // Only the cells drawn: a narrow list keeps its rank and extra figures hidden, and a hidden cell never comes on screen.
      const cells = page.getByTestId('venue-contract-list').locator('tbody tr[data-symbol] td').filter({ visible: true });
      await expect(cells.first()).toBeVisible({ timeout: 30_000 });
      for (const cell of await cells.all()) await cell.scrollIntoViewIfNeeded();
      await expect
        .poll(() => Date.now() - newest, { timeout: 90_000, message: 'the desk has asked the venue everything it asks' })
        .toBeGreaterThan(12_000);
    } finally {
      await page.close();
    }
    await venueMinutePassed(began);
  });
}

/**
 * Live only: waits until the box's venue weight window (packages/venue-hyperliquid/src/budget.ts, 60 s) no longer holds
 * the reads made since `sinceMs`. One desk open spends about 600 of the box's 1,050, so a step opening the desk again
 * within that minute has its reads refused ("the box's venue weight is spent"). Nothing reads the window's state, so this
 * waits out its length.
 */
export async function venueMinutePassed(sinceMs) {
  await expect
    .poll(() => Date.now(), { timeout: 75_000, intervals: [1_000], message: "the box's venue weight window has passed" })
    .toBeGreaterThan(sinceMs + WEIGHT_WINDOW_MS);
}

/** Room for one more desk and the page before it: three desks and a markets list spent the TEST venue's 20,000 (#16996). */
const TEST_DESK_WEIGHT = 6_000;

/**
 * TEST venue only: waits for its next minute when the app's reads have left too little of this one for a desk to open.
 * The desk would show "Couldn't load this market" (HTTP 429), as it does when Hyperliquid's own minute is spent. Whatever
 * opens a page that reads the exchange calls it first: a quick machine fits enough of them in one minute to spend it (#17288).
 * `weight` is what that page and the rest of its step may spend.
 */
export async function testVenueMinuteHasRoom(weight = TEST_DESK_WEIGHT) {
  if (!onSimulator) return;
  const { status, body } = await testVenue('/test/switches', {});
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  const { spent, limit, endsInMs } = body.appWeightMinute;
  if (limit === null || limit - spent >= weight) return;
  journeyTest.setTimeout(journeyTest.info().timeout + endsInMs);
  const until = Date.now() + endsInMs;
  await expect
    .poll(() => Date.now(), { timeout: endsInMs + 5_000, intervals: [500], message: "the TEST venue's next minute has begun" })
    .toBeGreaterThan(until);
}

/**
 * For a file that opens the desk more than once: `ready()` before each open waits out the weight the last step's desk
 * spent, and `within(ms)` is how long to poll the venue's own record (both live only; venue-minute.mjs).
 */
export function venuePace(test, venue) {
  const pace = deskPace(venue.kind, { now: () => Date.now(), windowPassed: venueMinutePassed });
  test.afterEach(() => pace.closed());
  return { ready: pace.ready, within: (ms) => confirmWithin(venue.kind, ms) };
}

/**
 * The trading session a session-key venue needs before any order, from the desk's own panel, signed once by the wallet;
 * nothing when this tab's session is already live. The line is waited for first, so a session not yet read is never
 * taken for one that needs a start. When the account's wallet connection has run out since it was made (the local
 * stack's is a TEST 60 s, and a live desk can take longer than that to load), the start first asks the wallet to connect
 * again, then for the session's approval: both sheets are answered, and nothing more.
 */
export async function startVenueSession(page) {
  const session = page.getByTestId('venue-session');
  const line = session.getByTestId('venue-session-line');
  await expect(line, "the desk's session line, read from the venue").toBeVisible({ timeout: 30_000 });
  if ((await line.getAttribute('data-session')) === 'live') return;
  await session.getByTestId('venue-session-start').click();
  await continueInWallet(page);
  const live = session.locator('[data-testid="venue-session-line"][data-session="live"]');
  const approval = page.getByRole('dialog', { name: 'Check before you sign', exact: true });
  await expect(live.or(approval).first(), 'the session live, or its approval asked after the wallet connected again').toBeVisible({
    timeout: 60_000,
  });
  if (await approval.isVisible()) await continueInWallet(page);
  await live.waitFor({ timeout: 60_000 });
}

/**
 * Signs in, installs the browser TEST wallet with this key on the venue's chain, opens a venue page that is not a desk
 * (an order, the order history) and connects the wallet when the page asks. Returns the wallet.
 */
export async function openVenuePage(page, who, path, privateKey) {
  const { chainId } = await venueInfo();
  const wallet = await installTestWallet(page, { chainId, privateKey });
  await signIn(page, who);
  await testVenueMinuteHasRoom();
  await page.goto(path);
  if (path === '/money') await openMoneyBreakdown(page);
  const address = page.getByTestId('venue-wallet-address');
  await connectWhenAsked(page, address);
  await expect(address).toHaveText(wallet.address.toLowerCase());
  return wallet;
}

/** A balance row of the desk's venue balances: free, used and total as the desk shows them. */
export async function shownBalance(page, asset) {
  const row = page.getByTestId('venue-balances').locator(`tr[data-asset="${asset}"]`);
  await expect(row).toBeVisible();
  const cell = async (name) => (await row.locator(`[data-cell="${name}"]`).innerText()).replace(/,/g, '');
  return { free: await cell('free'), used: await cell('used'), total: await cell('total') };
}

/** A decimal string's exact value, so "1000" and "1000.0" compare equal. */
/** A tick's decimal places, trailing zeros aside. */
const tickDigits = (tick) => (tick.split('.')[1] ?? '').replace(/0+$/, '').length;

/** `exact` rounded half away from zero to `tick`'s decimal places. */
function onTick(exact, tick) {
  const step = 10n ** BigInt(18 - tickDigits(tick));
  const units = toUnits(exact);
  const abs = units < 0n ? -units : units;
  const rounded = ((abs + step / 2n) / step) * step;
  return fromUnits(units < 0n ? -rounded : rounded);
}

/** The tick of `symbol` on the venue's own market list, as `owner` reads it. */
export async function marketTick(owner, symbol, base = TEST_VENUE) {
  const market = (await venueRecord(owner, '/markets', {}, base)).value.find((m) => m.symbol === symbol);
  expect(market, `${symbol} is on the venue's own market list`).toBeTruthy();
  return market.tickSize;
}

/**
 * A price on the positions room's row (J-derivatives-01 #9): at its market's own digits, the venue's figure rounded to
 * the market's tick, with the venue's exact figure on hover.
 */
export async function expectVenuePrice(cell, exact, tick, options = {}) {
  await expect(cell.locator('[title]')).toHaveAttribute('title', exact, options);
  const shown = (await cell.innerText()).replace(/,/g, '').trim();
  const digits = tickDigits(tick);
  expect(shown, `a price at the ${tick} tick's digits`).toMatch(new RegExp(`^-?\\d+${digits ? `\\.\\d{${digits}}` : ''}$`));
  expect(sameDecimal(shown, onTick(exact, tick)), `${shown} is ${exact} at the market's digits`).toBe(true);
}

/**
 * The positions room on the desk (J-derivatives-01 #9): the P&L layout, where Positions spans the desk beside the
 * ticket. Trade's Positions keeps the redesign's quarter column and scrolls sideways, cutting the step's figures.
 * Answers once each named cell of `row` lies whole inside the Positions panel, none scrolled out of view.
 */
export async function openPositionsRoom(page, row, cells) {
  const panel = page.getByTestId('perps-blotter');
  const pnl = page.getByRole('navigation', { name: 'Layouts', exact: true }).getByRole('button', { name: 'P&L', exact: true });
  await pnl.click();
  await expect(pnl).toHaveAttribute('aria-current', 'true');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.scrollIntoViewIfNeeded();
  const outside = async () => {
    const box = await panel.boundingBox();
    const out = [];
    for (const name of cells) {
      const cell = await row.locator(`[data-cell="${name}"]`).boundingBox();
      if (!box || !cell || cell.x < box.x - 0.5 || cell.x + cell.width > box.x + box.width + 0.5) out.push(name);
    }
    return out;
  };
  await expect.poll(outside, { message: "the step's figures whole inside the positions room" }).toEqual([]);
}

/**
 * Every venue time the desk's positions read answered with (J-derivatives-01 #9): the asOf of each GET of our door's
 * /api/v1/venue/positions from now on. Start it before the desk opens, so the read the positions room shows is in it.
 */
export function positionsReadTimes(page) {
  const times = [];
  page.on('response', (r) => {
    const isRead = (url) => url.pathname === '/api/v1/venue/positions';
    if (r.request().method() !== 'GET' || !asksOf(r.url()).some(isRead)) return;
    void answersOf(r).then((all) => {
      for (const { url, body } of all) if (isRead(url) && typeof body?.asOf === 'string') times.push(body.asOf);
    });
  });
  return times;
}

/**
 * The positions room's as-of line names the time the venue stamped on one of the positions reads the desk made after
 * `from` (ms), written as the app writes an event's time to the second: never only a time-shaped text.
 */
export async function expectPositionsAsOf(page, room, times, from) {
  const line = room.getByTestId('venue-as-of');
  const unmatched = async () => {
    const shown = (await line.textContent())?.trim() ?? '';
    for (const at of times.filter((t) => Date.parse(t) >= from - 1_000)) {
      if (shown === `As of ${await shownStamp(page, at, { seconds: true })}`) return null;
    }
    return `"${shown}" names no time of the ${times.length} positions reads since ${new Date(from).toISOString()}`;
  };
  await expect.poll(unmatched, { timeout: 15_000 }).toBeNull();
}

export function sameDecimal(a, b) {
  const units = (x) => toUnits(String(x).replace(/,/g, '').replace('−', '-').trim());
  return units(a) === units(b);
}

/**
 * A gain or a loss the way the desk writes it: `value` to its last digit, or to the cent, with a plus or a real minus before
 * it, thousands in commas, and no sign before zero.
 */
export function signedLook(value, { cents = false } = {}) {
  const units = toUnits(value);
  const size = units < 0n ? -units : units;
  const cent = 10n ** 16n;
  const near = ((size + cent / 2n) / cent) * cent;
  const plain = value.replace(/^-/, '');
  const [whole, fraction = ''] = (cents && near > 0n ? fromUnits(near) : cents && size > 0n ? fromUnits(size) : plain).split('.');
  const digits = cents ? fraction.padEnd(2, '0') : fraction;
  return `${units === 0n ? '' : units < 0n ? '−' : '+'}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${digits ? `.${digits}` : ''}`;
}

/** True when `shown` is `value` with the desk's own sign before it: a plus, a real minus, or nothing before zero. */
export function sameSigned(shown, value) {
  const [, sign = '', figure = ''] = /^([^\d]?)([\d,.]+)$/.exec(shown.trim()) ?? [];
  const units = toUnits(value);
  return (
    figure !== '' && sign === (units === 0n ? '' : units < 0n ? '−' : '+') && sameDecimal(figure, fromUnits(units < 0n ? -units : units))
  );
}

/** The plain decimal under a gain or a loss the desk shows; throws when its sign is not written the desk's way. */
export function plainOf(shown) {
  const plain = shown.trim().replace(/^\+/, '').replace(/^−/, '-').replaceAll(',', '');
  if (!sameSigned(shown, plain)) throw new Error(`not a signed figure as the desk writes it: ${shown}`);
  return plain;
}

/** The venue's balance of `asset` for `owner`, from its own record (on the TEST venue at `base`). */
export async function venueBalance(owner, asset, base = TEST_VENUE) {
  const body = await venueRecord(owner, '/balances', {}, base);
  return body.value.find((b) => b.asset === asset) ?? { asset, free: '0', locked: '0', total: '0' };
}

// cacheTime 0: viem otherwise answers a read from a 4 s cache, so a figure at a later block could repeat an earlier one.
const testChainClient = createPublicClient({ transport: http(GATE_URL), cacheTime: 0 });

/**
 * A wallet's token balance as the stack's TEST chain itself reports it (read straight through the chain's gate, never
 * through our door or our ledger), at `blockNumber` when given. The outside record for a step whose figure the chain
 * reports, as `venueBalance` is for a step whose figure the TEST venue reports. Raw token units, as a bigint.
 */
export async function chainBalance(token, owner, blockNumber) {
  return testChainClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [owner],
    ...(blockNumber === undefined ? {} : { blockNumber }),
  });
}

/**
 * A venue journey's run state: the account and wallet its #1 made, with the wallet's address as `owner`. A later step
 * that finds none fails naming #1, never acting as someone else.
 */
export function venueRunState(run, journey) {
  const s = run.read();
  if (!s.account || !s.walletKey) throw new Error(`${journey} #1 made no account and wallet, so this step has no one to act as`);
  return { ...s, owner: privateKeyToAccount(s.walletKey).address.toLowerCase() };
}

/** Every signing write the page sends to the door (prepare, submit), so a step can show nothing was sent. */
export function venueWrites(page) {
  const sent = [];
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    if (r.method() === 'POST' && (p === '/api/v1/venue/prepare' || p === '/api/v1/venue/submit')) sent.push(p);
  });
  return sent;
}

/** A reply our door accepted: its body, or the step fails with what it said. */
export function doorOk(res) {
  expect(res.status, JSON.stringify(res.body).slice(0, 600)).toBe(200);
  return res.body;
}

/** A prepared venue action signed by a wallet key, in the shape our door's submit takes. */
export async function signPrepared(key, prepared) {
  const t = prepared.typedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

/** One action the person's own wallet signs, through our door: prepared, signed, sent, and accepted by the venue. */
export async function walletDoorAct(
  session,
  key,
  { subAccount = null, intent, actionKey = null, removesStop = false, stepUpApprovalId = null },
) {
  const owner = key.address.toLowerCase();
  const prepared = doorOk(
    await session.post('/api/v1/venue/prepare', {
      owner,
      subAccount,
      signer: { role: 'owner', address: owner },
      intent,
      actionKey,
      removesStop,
      ...(stepUpApprovalId ? { stepUpApprovalId } : {}),
    }),
  );
  const sent = doorOk(
    await session.post('/api/v1/venue/submit', { actionKey: prepared.actionKey, signature: await signPrepared(key, prepared.prepared) }),
  );
  expect(sent.outcome, JSON.stringify(sent.outcome).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
  return { ...sent, nonce: prepared.prepared.nonce };
}

/** Keys sorted, no spaces: the canonical form svc-trade hashes (services/svc-trade/src/admin/common.ts payloadHash). */
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}
/** The payload hash svc-trade binds an operator's two-person change to (`sha256:` over the canonical body). */
export const tradePayloadHash = (body) => `sha256:${createHash('sha256').update(canonical(body)).digest('hex')}`;

/**
 * An action signed by what signs it: on the simulator (`sessionVenue` false) the wallet's "Check before you sign" sheet
 * is passed; on Hyperliquid (live or replayed) the trading session key signed it already, so no sheet opens.
 */
export async function signedByWhatSigns(page, sessionVenue) {
  if (!sessionVenue) await continueInWallet(page);
}
