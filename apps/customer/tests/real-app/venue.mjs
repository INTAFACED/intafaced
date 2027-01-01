import { createPublicClient, erc20Abi, http, keccak256, toHex } from 'viem';
import { partnerRecord } from '../../../../tooling/scripts/local-test-partner-record.mjs';
import { GATE_URL } from '../../../../tooling/scripts/local-test-facts.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { expect, test as journeyTest } from './journey.mjs';
import { api, ORIGIN, restartService, restartWithSetting, stackUrl, startService, toUnits, worldState } from './stack.mjs';

import { confirmWithin, deskPace, WEIGHT_WINDOW_MS, weightWaitMs } from './venue-minute.mjs';
import { HL_TRADER_KEY_ENV, HyperliquidFileError, hlLiveKey, hyperliquidFileRun } from './hl-file-run.mjs';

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
 * Turns the door on for this file. Trade's restart with the setting on also starts the TEST venue (local-test-stack.mjs
 * `cmdStart`). A file that does not open it sees it off: `worldState` says that it stands open, and the next file shuts it
 * first (world-restore.mjs `enterFile`), also when a worker died before its afterAll. After the last file it stays open on a
 * GitHub machine, which ends with it; anywhere else the worker shuts it as it exits.
 *
 * `{ strict: false }` starts the TEST venue without the limits of the real one (local-test-venue.mjs `strict`), for a file
 * whose steps were written on it. Every other file keeps them. It holds for the whole file, so a restart in it keeps the
 * venue it started.
 *
 * `ready` runs when this file's own venue answers and trade has not asked it anything yet. What the venue can do is set
 * there: trade reads it once, as it starts. `beside` is what the file prepares meanwhile without trade; it gets the browser.
 */
export function venueForThisFile(test, value = 'on', { recording = null, trader = null, strict = true, ready = null, beside = null } = {}) {
  const strictBefore = process.env[STRICT];
  const strictBack = () => {
    if (strictBefore === undefined) delete process.env[STRICT];
    else process.env[STRICT] = strictBefore;
  };
  const hl = hyperliquidFileSettings(value, recording, trader);
  const readsItself = value === 'hl-testnet' && keepsNoRecording(recording);
  const offOnExit = () => {
    if (process.env.GITHUB_ACTIONS || !worldState.read().doorOpen) return;
    try {
      restartWithSetting('trade', SWITCH, null);
      worldState.write({ ...worldState.read(), doorOpen: false });
    } catch {
      /* the worker is exiting: a failed switch-off has no one left to report to */
    }
  };
  const open = async () => {
    const settings = { ...hl, [SWITCH]: value };
    if (ready) {
      await startService('test-venue', settings);
      await ready();
    }
    await restartService('trade', settings);
    // The page may then reach the test network, which its own server says in the page's policy.
    if (readsItself) await restartService('customer', settings);
  };
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    process.off('exit', offOnExit);
    process.once('exit', offOnExit);
    if (!strict) process.env[STRICT] = 'off';
    worldState.write({ ...worldState.read(), doorOpen: true });
    onSimulator = SIMULATED.has(value);
    // `on` is the one TEST venue; `two` adds the second (J-derivatives-28), started and stopped the same way.
    // `hl-recorded` and `hl-testnet` are Hyperliquid's test network, replayed from this file's recording or live and
    // recorded into it, for the address the file's wallet signs as.
    await Promise.all([open(), beside?.(browser)]);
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
    // The next file shuts the simulator's door, if it doesn't open its own. Hyperliquid's is shut now, before its recording is written: trade then
    // asks the venue nothing more, and writing it holds up every answer. Unset (`null`), not `'off'`: both leave the door off, and
    // `'off'` records `offOverrides` so world-restore restarts again.
    if (!SIMULATED.has(value)) {
      restartWithSetting('trade', SWITCH, null);
      worldState.write({ ...worldState.read(), doorOpen: false });
      if (readsItself) restartWithSetting('customer', SWITCH, null);
      else if (value === 'hl-testnet') await venueOk(TEST_VENUE, '/recording/save', {});
    }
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

/** One call to the TEST venue: its JSON answer and status. Amounts travel as decimal strings. */
export async function testVenue(path, body) {
  return testVenueAt(TEST_VENUE, path, body);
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
  if (base === `${stackUrl('bank')}/test-partner`) return partnerRecord(path, account);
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

/** What a person's page may ask of the exchange in an untouched minute is 750. A desk that opens asks for about 550 of it, an order and its receipt for less. */
const LIVE_DESK = 550;
export const LIVE_STEP = 400;

/**
 * Live only: waits until the adapter says that this minute still has `need` for a page, and never longer than a whole minute. Waiting out a whole
 * minute before each step made one daily run take over an hour.
 */
export async function venueRoom(need = LIVE_DESK) {
  const since = Date.now();
  const has = async () => Date.now() > since + WEIGHT_WINDOW_MS || (await venueOk(TEST_VENUE, '/weight')).left >= need;
  await expect.poll(has, { timeout: 75_000, intervals: [1_000], message: "the venue's minute has room" }).toBe(true);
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
  const pace = deskPace(venue.kind, { now: () => Date.now(), windowPassed: () => venueRoom() });
  test.afterEach(() => pace.closed());
  return { ready: pace.ready, within: (ms) => confirmWithin(venue.kind, ms) };
}

export function sameDecimal(a, b) {
  const units = (x) => toUnits(String(x).replace(/,/g, '').replace('−', '-').trim());
  return units(a) === units(b);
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
