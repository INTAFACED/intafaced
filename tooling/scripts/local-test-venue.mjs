import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEST_CHAIN_ID } from './local-test-chain.mjs';
import { STACK_PORTS, localStackState, stackUrl } from './local-test-facts.mjs';
import { testRealMarket } from './local-test-real-market.mjs';
import { oneFileOf } from './one-file.mjs';
import { loadProfile } from './owner-settings.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VENUE_SIM_DIST = path.join(REPO, 'packages', 'venue-sim', 'dist', 'index.js');
export function testVenuePerpetuals() {
  return fs
    .readdirSync(path.join(REPO, 'packages', 'venue-sim', 'src', 'instruments'))
    .filter((name) => /^\d{4}-[A-Z0-9-]+-PERP\.ts$/.test(name))
    .sort()
    .map((name) => name.slice(5, -'.ts'.length));
}

const VENUE_HL_DIST = path.join(REPO, 'packages', 'venue-hyperliquid', 'dist', 'index.js');
export const VENUE_PRACTICE_DIST = path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js');

/** The packages above that a TEST venue of this kind loads. The simulator reads from Hyperliquid's what that exchange doesn't offer. */
export function venuePackages(kind) {
  if (kind === 'practice' || kind === PRACTICE_TEST) return ['packages/venue-practice'];
  const hyperliquid = 'packages/venue-hyperliquid';
  return kind === 'hl-recorded' || kind === 'hl-testnet' ? [hyperliquid] : ['packages/venue-sim', hyperliquid];
}
/** What the TEST venue loads of whichever kind: a process that may be asked for one while it runs counts them all. */
export const everyVenuePackage = () => [...new Set(['practice', 'hl-recorded', 'on'].flatMap((kind) => venuePackages(kind)))];

const TEST_APP_CHAIN_ID = TEST_CHAIN_ID;

export function testVenueChainId(raw) {
  const text = (raw ?? '').trim();
  if (text === '') return TEST_APP_CHAIN_ID;
  if (!/^[1-9][0-9]{0,15}$/.test(text)) throw new Error(`TEST_VENUE_CHAIN_ID must be a positive whole number, got ${JSON.stringify(raw)}`);
  return Number(text);
}

export function testVenueId(raw) {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  if (!/^test-venue-sim-[a-z0-9]{4,16}$/.test(text))
    throw new Error(`TEST_VENUE_ID must be test-venue-sim- and 4 to 16 lower-case letters or digits, got ${JSON.stringify(raw)}`);
  return text;
}

/** The play-money exchange on TEST prices made up here. To every service it is `practice`; only its venue starts differently. */
const PRACTICE_TEST = 'practice-test';
const ONE_VENUE_KINDS = new Set(['hl-recorded', 'hl-testnet', 'practice', PRACTICE_TEST]);

export function userVenueSwitchOn(raw) {
  return userVenueCount(raw) > 0;
}

export function userVenueCount(raw) {
  const text = (raw ?? '').trim();
  if (text === '' || text === 'off') return 0;
  if (text === 'on' || ONE_VENUE_KINDS.has(text)) return 1;
  if (text === 'two') return 2;
  throw new Error(
    `LOCAL_STACK_USER_VENUE must be unset, off, on, two, hl-recorded, hl-testnet, practice or practice-test (got ${JSON.stringify(raw)})`,
  );
}

export function venueSimStrictOn(raw, defaultOn = false) {
  const text = (raw ?? '').trim();
  if (text === '') return defaultOn;
  if (text === 'off') return false;
  if (text === 'on') return true;
  throw new Error(`LOCAL_STACK_VENUE_SIM_STRICT must be unset, off or on (got ${JSON.stringify(raw)})`);
}

export function userVenueKind(raw) {
  if (userVenueCount(raw) === 0) return null;
  const kind = startedVenueKind(raw);
  return kind === PRACTICE_TEST ? 'practice' : kind;
}

/** The kind the TEST venue itself is started with. */
export function startedVenueKind(raw) {
  const text = (raw ?? '').trim();
  return ONE_VENUE_KINDS.has(text) ? text : 'sim';
}

const FIRST_TEST_VENUE_ORDERS_PER_ACTION = 10;
const SECOND_TEST_VENUE = { id: 'test-venue-sim-b', displayName: 'Venue simulator B', levelSize: '5' };

export const TEST_VENUE_DEPOSIT_ADDRESS = '0x00000000000000000000000000000000de905170';
const TEST_VENUE_DEPOSIT_ASSET = 'USDC';
const TEST_USD_DECIMALS = 6;
const TEST_VENUE_DEPOSIT_TERMS = {
  credits: 'sender',
  minimum: '5',
  confirmations: 3,
  arrivalSeconds: 60,
  network: 'TEST chain',
  warning:
    'TEST: send only TEST USDC on TEST chain to this address. A transfer on any other chain, or of any other token, is not credited.',
};
const TEST_VENUE_DEPOSIT_EXPLORER = '/chain/tx/';

const FIRST_TEST_VENUE_SCHEDULED_CANCEL_MIN_LEAD_MS = 5_000;

function testVenueDepositRoute({ rpcUrl, token }) {
  const r = (rpcUrl ?? '').trim();
  const t = (token ?? '').trim().toLowerCase();
  if (r === '' || t === '') return null;
  if (!/^0x[0-9a-f]{40}$/.test(t)) throw new Error(`TEST_VENUE_DEPOSIT_TOKEN must be a 0x address, got ${JSON.stringify(token)}`);
  return {
    chainId: TEST_APP_CHAIN_ID,
    token: t,
    tokenDecimals: TEST_USD_DECIMALS,
    address: TEST_VENUE_DEPOSIT_ADDRESS,
    asset: TEST_VENUE_DEPOSIT_ASSET,
    ...TEST_VENUE_DEPOSIT_TERMS,
  };
}

export async function serveTestVenue({
  host,
  port,
  appEnv,
  betaPosture,
  chainId,
  rpcUrl = '',
  depositToken = '',
  second = false,
  id = null,
  kind = 'sim',
  strict = false,
  hl = { recording: null, trader: null },
  practiceFile = null,
  protocolDb = null,
  env = process.env,
}) {
  const refused = liveTestNetworkRefusal(kind, env);
  if (refused) throw new Error(refused);
  if (!second && (kind === 'practice' || kind === PRACTICE_TEST))
    return servePracticeVenue({
      host,
      port,
      appEnv,
      betaPosture,
      file: practiceFile,
      protocolDb,
      route: testVenueDepositRoute({ rpcUrl, token: depositToken }),
      rpcUrl,
      market: kind === PRACTICE_TEST ? testRealMarket() : null,
    });
  if (!second && (kind === 'hl-recorded' || kind === 'hl-testnet'))
    return serveHyperliquidVenue({ host, port, appEnv, betaPosture, kind, ...hl });
  if (!fs.existsSync(VENUE_SIM_DIST)) {
    throw new Error(`${path.relative(REPO, VENUE_SIM_DIST)} is not built: pnpm --filter @intafaced/venue-sim... build`);
  }
  const sim = await import(pathToFileURL(VENUE_SIM_DIST).href);
  const realVenue = strict && !second ? await hyperliquidNotOffered() : null;
  const deposit = second ? null : testVenueDepositRoute({ rpcUrl, token: depositToken });
  const which = second
    ? {
        id: id ? `${id}-b` : SECOND_TEST_VENUE.id,
        displayName: SECOND_TEST_VENUE.displayName,
        positionModes: ['one_way', 'hedge'],
        positionMoves: true,
      }
    : {
        ...(id ? { id } : {}),
        ordersPerAction: FIRST_TEST_VENUE_ORDERS_PER_ACTION,
        scheduledCancelMinLeadMs: FIRST_TEST_VENUE_SCHEDULED_CANCEL_MIN_LEAD_MS,
      };
  const started = await sim.startTestVenueServer({
    host,
    port,
    appEnv,
    betaPosture,
    chainId,
    deposit,
    ...(realVenue ? { realVenue } : {}),
    ...which,
  });
  const seeded = await sim.seedTestVenue(started.sim, second ? { levelSize: SECOND_TEST_VENUE.levelSize } : {});
  const log = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
  if (deposit) started.sim.switches.depositExplorerTxUrl = TEST_VENUE_DEPOSIT_EXPLORER;
  const stopDeposits = deposit ? await sim.startChainDeposits({ sim: started.sim, route: deposit, rpcUrl, log }) : null;
  const stopCoreWriter = deposit
    ? sim.startCoreWriter({ sim: started.sim, rpcUrl, log, evm: { token: deposit.token, decimals: deposit.tokenDecimals } })
    : null;
  if (stopDeposits || stopCoreWriter) {
    started.server.once('close', () => {
      stopDeposits?.();
      stopCoreWriter?.();
    });
  }
  log({
    msg: 'test-venue.listening',
    label: 'TEST',
    url: started.url,
    chainId: started.sim.chainId,
    strict: started.sim.realVenue,
    seeded: seeded.orders,
    deposit,
  });
  return started;
}

export const LIVE_TEST_NETWORK_SWITCH = 'LOCAL_STACK_LIVE_TEST_NETWORK';

export const HL_TESTNET_WALLET_NODE = Object.freeze({ chainId: 421614, url: 'https://sepolia-rollup.arbitrum.io/rpc' });

/** The same test network at a free node that still knows old balances, which the one above drops within the hour. It serves no other network. */
export const HL_TESTNET_BALANCE_NODE = Object.freeze({ chainId: 421614, url: 'https://arbitrum-sepolia.gateway.tenderly.co' });

export function walletProviderNodes(kind, env) {
  if (kind !== 'hl-testnet' || liveTestNetworkRefusal(kind, env)) return '';
  return JSON.stringify({ [HL_TESTNET_WALLET_NODE.chainId]: HL_TESTNET_WALLET_NODE.url });
}

/**
 * What the explorer reads on Arbitrum Sepolia for one wallet: the two test USDC a wallet holds there, the one Hyperliquid's test
 * bridge takes (its contract calls itself USDC2) and Circle's, which its fast withdrawals pay. From the first block of 1 October 2026.
 */
export function explorerWalletNetworks(kind, env) {
  if (kind !== 'hl-testnet' || liveTestNetworkRefusal(kind, env)) return '';
  return JSON.stringify([
    {
      chainId: HL_TESTNET_WALLET_NODE.chainId,
      rpcUrl: HL_TESTNET_WALLET_NODE.url,
      startHeight: 314_457_584,
      logRange: 10_000_000,
      readsPerSecond: 5,
      tokens: [
        { address: '0x1baabb04529d43a73232b713c0fe471f7c7334d5', symbol: 'USDC' },
        { address: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d', symbol: 'USDC' },
      ],
      coin: { symbol: 'ETH', rpcUrl: HL_TESTNET_BALANCE_NODE.url, readsPerSecond: 3 },
    },
  ]);
}

const LIVE_KINDS = {
  'hl-testnet': 'reaches the live Hyperliquid test network, which only the hosted beta and the daily live run read from this box',
  practice: "reads the real market's public prices live, which only the hosted beta and one trial stack do from this box",
};

export function liveTestNetworkRefusal(kind, env) {
  const what = LIVE_KINDS[kind];
  if (!what || (env[LIVE_TEST_NETWORK_SWITCH] ?? '').trim() === 'on') return null;
  return `LOCAL_STACK_USER_VENUE=${kind} ${what}: set ${LIVE_TEST_NETWORK_SWITCH}=on beside it only there; elsewhere use hl-recorded (#11061)`;
}

export function testVenueKind(raw) {
  const text = (raw ?? '').trim();
  if (text === '' || text === 'sim') return 'sim';
  if (ONE_VENUE_KINDS.has(text)) return text;
  throw new Error(`TEST_VENUE_KIND must be sim, hl-recorded, hl-testnet, practice or practice-test (got ${JSON.stringify(raw)})`);
}

async function hyperliquidNotOffered() {
  if (!fs.existsSync(VENUE_HL_DIST)) {
    throw new Error(`${path.relative(REPO, VENUE_HL_DIST)} is not built: pnpm --filter @intafaced/venue-hyperliquid... build`);
  }
  return (await import(pathToFileURL(VENUE_HL_DIST).href)).HYPERLIQUID_NOT_OFFERED;
}

// External: a Hyperliquid account lists its arrivals only when asked, and svc-trade asks only once the account's totals move.
const recordArrivals = (venue, owner) => venue.arrivals({ venueId: venue.venue.id, owner, subAccount: null });

function liveRecorder({ hl, file, recording, trader, fetch = (url, init) => globalThis.fetch(url, init) }) {
  const calls = [];
  const live = hl.recordingFetch(fetch, calls);
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const note = `TEST answers of the Hyperliquid test network, recorded live by LOCAL_STACK_USER_VENUE=hl-testnet for ${recording}.`;
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(hl.traderRecording(calls, trader, note))}\n`);
    fs.renameSync(`${file}.tmp`, file);
    return calls.length;
  };
  return { fetch: live, onStreamed: live.streamed, save };
}

async function serveHyperliquidVenue({ host, port, appEnv, betaPosture, kind, recording = null, trader = null }) {
  if (!fs.existsSync(VENUE_HL_DIST)) {
    throw new Error(`${path.relative(REPO, VENUE_HL_DIST)} is not built: pnpm --filter @intafaced/venue-hyperliquid... build`);
  }
  const hl = await import(pathToFileURL(VENUE_HL_DIST).href);
  const file = recording ? hlRecordingPath(recording) : null;
  let fetch;
  let onStreamed;
  let save;
  let misses = () => [];
  if (kind === 'hl-recorded') {
    const replay = file
      ? hl.replayRecording(hl.parseRecording(JSON.parse(fs.readFileSync(file, 'utf8'))), { trader })
      : hl.replayRecording(hl.loadOrderRecording());
    fetch = replay;
    misses = () => replay.misses;
  } else if (file) {
    ({ fetch, onStreamed, save } = liveRecorder({ hl, file, recording, trader }));
    for (const signal of ['SIGTERM', 'SIGINT'])
      process.once(signal, () => {
        save();
        process.exit(0);
      });
  }
  const source = { kind, recording, trader, misses: () => misses(), ...(save ? { save } : {}) };
  const perpDexs = kind === 'hl-testnet' ? HL_TESTNET_PERP_DEXS : [];
  const live = kind === 'hl-testnet';
  const started = await hl.startHyperliquidVenueServer({
    host,
    port,
    appEnv,
    betaPosture,
    source,
    perpDexs,
    live,
    // Live, a person is offered the fast way out as on the beta, also while a recording is kept: its other networks are asked past the recorder.
    fastWithdrawals: live,
    // The stack's own TEST chain goes by Base Sepolia's id, so the app can't read what arrives on the real one (#16523).
    fastWithdrawalsNotTo: [TEST_CHAIN_ID],
    ...(fetch ? { fetch } : {}),
    ...(onStreamed ? { marketStream: true, onStreamed } : {}),
  });
  if (live && file) await recordArrivals(started.venue, trader);
  process.stdout.write(
    `${JSON.stringify({ msg: 'test-venue.listening', label: 'TEST', url: started.url, venue: started.venue.venue.id, kind, recording, trader })}\n`,
  );
  return started;
}

const HL_TESTNET_PERP_DEXS = Object.freeze(['xyz']);

/** Play money at the real market's prices, every live market of it (project-state#5356): what every person starts with. */
const PRACTICE_START = '10000';

export const practiceAccountsFile = (state) => path.join(state, 'practice-accounts.sqlite');
/** Written whole every hour by the venue itself; the beta's backup takes this one, never the file in use. */
export const PRACTICE_ACCOUNTS_COPY = 'practice-accounts.copy.sqlite';
/** Every public trade of the real market, day by day. It stays on this machine: no backup takes it. */
export const REAL_TRADES = 'real-trades';

async function atTestProvider(address) {
  const reply = await fetch(`${stackUrl('test-wallet-provider')}/server/test-wallet`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address }),
    redirect: 'error',
    signal: AbortSignal.timeout(2000),
  });
  if (!reply.ok) throw new Error('TEST wallet provider unavailable');
  const answer = await reply.json();
  if (answer?.label !== 'TEST' || typeof answer.known !== 'boolean') throw new Error('unknown TEST wallet provider reply');
  return answer.known;
}

// Protocol records an embedded wallet only after the provider confirms the account owner.
// A pasted destination, contact or connected external wallet is never evidence of that.
export function practiceWalletCheck(sql, atProvider = atTestProvider) {
  return async (address) => {
    if (typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address)) return false;
    if (await atProvider(address)) return true;
    if (!sql) return false;
    try {
      const [row] = await sql`
        SELECT EXISTS (
          SELECT 1 FROM protocol.embedded_wallets
          WHERE provider = 'turnkey' AND test = false AND lower(address) = ${address.toLowerCase()}
        ) AS known`;
      if (typeof row?.known === 'boolean') return row.known;
    } catch {
      // Only a definite no lets the receipt scanner advance. Keep database details out of the chain log.
    }
    throw new Error('TEST account wallet lookup unavailable');
  };
}

async function servePracticeVenue({ host, port, appEnv, betaPosture, file, route, rpcUrl, market, protocolDb }) {
  if (!file) throw new Error('practice trading needs the file that holds its accounts');
  if (!fs.existsSync(VENUE_PRACTICE_DIST)) {
    throw new Error(`${path.relative(REPO, VENUE_PRACTICE_DIST)} is not built: pnpm --filter @intafaced/venue-practice... build`);
  }
  const { startPracticeServer } = await import(
    pathToFileURL(oneFileOf(REPO, process.env.LOCAL_STACK_ONE_FILE_KEY, VENUE_PRACTICE_DIST)).href
  );
  let sql = null;
  if (route && protocolDb && appEnv === 'dev') {
    const { default: postgres } = createRequire(path.join(REPO, 'packages', 'db', 'package.json'))('postgres');
    sql = postgres(protocolDb, {
      max: 1,
      connect_timeout: 2,
      idle_timeout: 10,
      onnotice: () => {},
      connection: { default_transaction_read_only: 'on', statement_timeout: 2000 },
    });
  }
  const started = await startPracticeServer({
    host,
    port,
    appEnv,
    betaPosture,
    chainId: TEST_APP_CHAIN_ID,
    // Its terms stand beside the app's own name for the network, so nothing more is said about it.
    chain: route && { route: { ...route, warning: null }, rpcUrl, isTestWallet: practiceWalletCheck(sql) },
    file,
    copy: path.join(path.dirname(file), PRACTICE_ACCOUNTS_COPY),
    candles: path.join(path.dirname(file), 'real-candles.sqlite'),
    interest: path.join(path.dirname(file), 'real-open-interest.sqlite'),
    tape: path.join(path.dirname(file), REAL_TRADES),
    start: PRACTICE_START,
    coins: null,
    dexs: HL_TESTNET_PERP_DEXS,
    noStart: practiceNoStart(),
    lends: process.env.PRACTICE_VENUE_LENDS === 'on',
    // Never on the real market's prices, so never on the beta.
    exitsWaitForWholeEntry: market !== null && process.env.TEST_VENUE_LIKE_REAL === 'on',
    // The made-up market has no people, so no public account is ever found there.
    ...(market ? { reader: market.reader, addresses: market.addresses } : {}),
  });
  if (sql) started.server.once('close', () => void sql.end({ timeout: 2 }));
  if (market) answerTestsAt(started.server, market);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void started.close().finally(() => process.exit(0)));
  process.stdout.write(
    `${JSON.stringify({ msg: 'test-venue.listening', url: started.url, venue: started.venue.venue.id, kind: 'practice' })}\n`,
  );
  return started;
}

/** What a test may do to the made-up market: move a price, as on the simulator, let somebody trade at one, leave less in a book, and cut the line to it for some seconds. Every other request is the exchange's own. */
function answerTestsAt(server, market) {
  const does = {
    '/test/set-mark': ({ symbol, price }) => market.setPrice(symbol, price),
    '/test/set-depth': ({ symbol, dollars }) => market.setDepth(symbol, dollars),
    '/test/set-funding': ({ symbol, rate }) => market.setFunding(symbol, rate),
    '/test/trade': ({ symbol, side, price, amount }) => market.tradeAt(symbol, { side, price, amount }),
    '/test/cut-line': ({ seconds }) => market.cutLine(seconds),
  };
  const [exchange] = server.listeners('request');
  server.removeAllListeners('request');
  server.on('request', async (req, res) => {
    const act = req.method === 'POST' && Object.hasOwn(does, req.url) ? does[req.url] : null;
    if (!act) return exchange(req, res);
    let ok = false;
    try {
      ok = act(JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString()));
    } catch {
      ok = false;
    }
    res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok }));
  });
}

/** Our own addresses, which the stack's jobs read, never get a person's practice money. A wallet's setting names it as `<wallet>=<address>`. */
export function practiceNoStart({ values } = loadProfile()) {
  return ['TRADE_USER_VENUE_BUILDER_ADDRESS', 'TRADE_OWN_FUNDS_WALLET'].flatMap(
    (name) => /0x[0-9a-fA-F]{40}$/.exec(values[name]?.value ?? '') ?? [],
  );
}

const HL_RECORDINGS_DIR = path.join(REPO, 'packages', 'venue-hyperliquid', 'recordings');

export function hlRecordingPath(name) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(name) || name.includes('..'))
    throw new Error(`a Hyperliquid recording's name is letters, digits, . _ and -, got ${JSON.stringify(name)}`);
  return path.join(HL_RECORDINGS_DIR, `${name}.json`);
}

export function hlSource(env) {
  const recording = (env.LOCAL_STACK_HL_RECORDING ?? '').trim() || null;
  const trader = (env.LOCAL_STACK_HL_TRADER ?? '').trim().toLowerCase() || null;
  if (!recording) return { recording: null, trader: null };
  hlRecordingPath(recording);
  if (!trader || !/^0x[0-9a-f]{40}$/.test(trader))
    throw new Error('LOCAL_STACK_HL_RECORDING needs LOCAL_STACK_HL_TRADER, the address the run signs as (never a key)');
  return { recording, trader };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serveTestVenue({
    host: process.env.TEST_VENUE_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_VENUE_PORT ?? STACK_PORTS['test-venue']),
    appEnv: process.env.APP_ENV,
    betaPosture: process.env.INTAFACED_BETA_POSTURE,
    chainId: testVenueChainId(process.env.TEST_VENUE_CHAIN_ID),
    rpcUrl: process.env.TEST_VENUE_RPC_URL,
    depositToken: process.env.TEST_VENUE_DEPOSIT_TOKEN,
    id: testVenueId(process.env.TEST_VENUE_ID),
    kind: testVenueKind(process.env.TEST_VENUE_KIND),
    strict: venueSimStrictOn(process.env.TEST_VENUE_STRICT),
    hl: hlSource(process.env),
    practiceFile: practiceAccountsFile(localStackState()),
  }).catch((err) => {
    process.stderr.write(`test-venue: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
