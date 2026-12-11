#!/usr/bin/env node
/**
 * THE BETA LINK — the Customer app on main, always on, on TEST funds only (#9346).
 *
 * One long-lived copy of the local test stack (tooling/scripts/local-test-stack.mjs) on the machine that runs it, in
 * its own checkout of origin/main, its own state folder and its own fixed slot, so the link never moves. A person
 * reaches it at its public name through a Cloudflare Tunnel the box dials out, behind Cloudflare Access (beta-front.mjs;
 * docs/runbooks/beta-link.md says how, step by step).
 *
 *   node tooling/beta/beta-host.mjs serve     the supervisor: a round now and every BETA_EVERY_MIN minutes (30), and the
 *                                             TEST mailbox page; after each round it restarts the public front when the
 *                                             checkout's beta-front.mjs changed (syncFront); it exits after a round that
 *                                             changed this file, asking systemd to start the new copy at once
 *   node tooling/beta/beta-host.mjs round     one round: fetch main, move the checkout to the head of main's newest
 *                                             finished journeys run (provenHead) when it has moved and a move is due
 *                                             (moveDue: with testers seen lately, once a day at BETA_MOVE_AT or
 *                                             on demand, #11029), launch or update the stack, run the TEST funds check,
 *                                             wait until it is readied, write status.json: `updating` from before the
 *                                             checkout moves until then, so the front shows its updating page, never a
 *                                             half-built app (#10299). A moved commit that fails goes back to the last
 *                                             good one and is refused until main moves past it. No move, `back` or `keep`
 *                                             goes to a build whose journeys run did not pass a money step the build served
 *                                             passed (moneyGate, #14660): the beta stays and status says which steps; a
 *                                             commit with no finished journeys run of its own is refused the same way
 *   node tooling/beta/beta-host.mjs move      on demand: the supervisor moves within 15 seconds, between slots;
 *                                             it also ends a hold that `back` set
 *   node tooling/beta/beta-host.mjs back [<sha>]   a commit that started but broke testers: within 15 seconds the
 *                                             supervisor moves the beta back to <sha>, a commit on main (default: the
 *                                             one before the commit served), and holds it there until main moves past
 *                                             the main of that moment; status names the held commit and why (#11065)
 *   node tooling/beta/beta-host.mjs keep <sha> <until> [<by>]   move the beta to <sha>, a commit on main (or the one it
 *                                             serves), and keep it there until <until> (an ISO time, at most KEEP_MAX_H
 *                                             hours from the ask): the launch candidate, so a 48-hour tester starts on it,
 *                                             ends its visits on that same build, and its count is stored for it; `move`
 *                                             ends it, `keep <sha> now` lets it go (keptFor)
 *   node tooling/beta/beta-host.mjs check [--state <dir>]   the TEST funds check alone, on the beta stack (or another
 *                                             stack's state folder); exit 1 on any finding. `--hosted <beta-host>`
 *                                             also passes the exact hosted allow list: the test networks' hosts and the
 *                                             beta's own, nothing else (hostedAllowList)
 *   node tooling/beta/beta-host.mjs status    each outside limit and what is left, read now (beta-limits.mjs), then which
 *                                             commit the beta serves and why, and what the last round found
 *   node tooling/beta/beta-host.mjs testers [--json]   where each invited tester is: stages, venue refusals with their
 *                                             words, errors, last action, and STUCK (beta-testers.mjs)
 *   node tooling/beta/beta-host.mjs backup    one backup now (beta-backup.mjs): the database and state files off the box,
 *                                             read back and restored; `serve` runs one a day at BETA_BACKUP_AT (#12400)
 *   node tooling/beta/beta-host.mjs stop      stop the beta stack (the supervisor's next round starts it again)
 *   node tooling/beta/beta-host.mjs install   write and start the systemd user service that runs `serve`
 *   node tooling/beta/beta-host.mjs invited-test [--checkout <dir>] [--root <dir>] [--watch]
 *                                             the journey-style test of invited testers (beta-invited.journey.mjs)
 *   node tooling/beta/beta-host.mjs revoke <email>   remove one tester: off the invite list for good, refused at the front
 *                                             and the mailbox, their live sessions ended, never approved or funded again
 *                                             (beta-invited.mjs revoke, #12398)
 *   node tooling/beta/beta-host.mjs owner-walk <email> | --clear   opt the one walker account with that TEST email in
 *                                             to the owner's wallet provider, for the walk that must pass there before
 *                                             invites open, or take it back; the next round restarts the stack (#11567)
 *
 * What it keeps (AGENTS.md floor 1, 7 and 8):
 *   - It moves no money and posts nothing: the stack's own start readies it (TEST gates, TEST market maker, TEST
 *     content), exactly as `verify launch` readies a journeys shard.
 *   - TEST funds only, shown by a check, not by a name: every process the stack started is read for every address in
 *     its environment, and one that names anything but this machine (127.0.0.1, localhost, ::1) or the beta's own
 *     public host (BETA_OWN_HOSTS: the tunnel brings it back to this stack) or the TEST wallet provider's node on the
 *     venue's network (BETA_ROUND_HOSTS) is a finding. The routes off the machine are the trade desks' venue,
 *     Hyperliquid's test network (BETA_USER_VENUE; its host is fixed in the adapter, never set by the environment), and
 *     that network's Arbitrum Sepolia node; no service can reach a real chain, venue, bank or card rail. The page must carry the
 *     stack's TEST banner. A failed check stops the stack: it fails closed, never open.
 *   - It never sets or invents a sanctions screening list. Without the owner's TEST screening file in the beta state
 *     folder (screening.local.json, the file local-test-stack.mjs reads), Edge refuses every call; the round then
 *     builds nothing and says so in status.json.
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN_EMAIL_HEADER, PUBLIC_ORIGIN, viewerToken } from './beta-front.mjs';
import {
  AGENTS_INVITE_PREFIX,
  agentsInvite,
  INVITED_RECENT_MS,
  TOKEN_RE,
  invitedPaths,
  readInvited,
  readRevoked,
  recordInvited,
} from './beta-invited.mjs';
import { limitsLine, limitsReport, readLimits } from './beta-limits.mjs';
import { BETA_BACKUP_AT, backupDue, backupPaths } from './beta-backup.mjs';
import { liveDeps } from './beta-testnet.mjs';
import { refusedIssuePath, refusedPass } from './beta-refused.mjs';
import { downIssuePath, downPass } from './beta-down.mjs';
import { REPORT_REPO, ghDeps } from './beta-reports.mjs';
import { JOURNEYS_ARTIFACT, shardsWithoutReport } from '../ci/post-merge-trust.mjs';
import { HISTORY_ARTIFACT, HISTORY_FILE, missingArtifact, moneyGuardAt } from '../ci/journey-verdict.mjs';
import { runJobsSync } from '../ci/run-jobs.mjs';
import { LAUNCH_CUSTODY_LAYER } from '../scripts/launch-custody.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';
import { HL_TESTNET_WALLET_NODE } from '../scripts/local-test-venue.mjs';
import { processRecordMatches, readProcessIdentity } from '../scripts/local-test-state.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);
// Launch's custody switch, which this file imports (BETA_STACK_SETTINGS): a change there restarts the supervisor too.
const LAUNCH_CUSTODY_FILE = fileURLToPath(new URL('../scripts/launch-custody.mjs', import.meta.url));
const selfHash = () => `${fileHash(SELF)}:${fileHash(LAUNCH_CUSTODY_FILE)}`;

/** The beta's fixed slot, from the one rule (stack-slots.json). Slot n adds 1000 × n to every stack port, so the link is stable. */
export { BETA_SLOT };
/** The Customer app on the beta slot. `localhost`, not 127.0.0.1: passkeys and T3's "Open on this device" need a name. */
export const BETA_LINK = `http://localhost:${3210 + 1000 * BETA_SLOT}/`;
/** The TEST mailbox page: the codes and links the beta stack "mails" into its LOCAL-TEST outbox file. */
export const MAILBOX_PORT = 6290;
const MAILBOX_LINK = `http://localhost:${MAILBOX_PORT}/`;
/** The TEST banner's words (apps/customer/deployment/test-banner.mjs BANNER_TEXT); the page must carry them. */
const BANNER_MARK = 'TEST FUNDS';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
/**
 * Names reserved so that they never reach a real service: the documentation networks (RFC 5737: 192.0.2.0/24,
 * 198.51.100.0/24, 203.0.113.0/24), the reserved top-level names (RFC 2606, RFC 6761: .example, .invalid, .test,
 * .localhost) and example.com, .net and .org. The stack uses them for settings a test must fill but nothing may reach
 * (svc-pay's terms page, svc-mining-pool's TLS door, svc-ops's restore archive). A real chain, venue or bank is none.
 */
export function reservedHost(host) {
  if (/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/.test(host)) return true;
  if (/(^|\.)(example|invalid|test|localhost)$/.test(host)) return true;
  return /(^|\.)example\.(com|net|org)$/.test(host);
}

export function betaPaths(home = os.homedir()) {
  const root = path.join(home, '.intafaced', 'beta');
  return {
    root,
    checkout: path.join(root, 'checkout'),
    state: path.join(root, 'state'),
    status: path.join(root, 'status.json'),
    log: path.join(root, 'round.log'),
    screening: path.join(root, 'state', 'screening.local.json'),
    ...invitedPaths(root),
    unit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta.service'),
    frontUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-front.service'),
    /** The public door, installed by hand with its credentials (docs/runbooks/beta-link.md); never rewritten here. */
    tunnelUnit: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-tunnel.service'),
    /** The tunnel's weights (tunnelDropInText), beside its hand-written unit. */
    tunnelDropIn: path.join(home, '.config', 'systemd', 'user', 'intafaced-beta-tunnel.service.d', '50-beta-priority.conf'),
    /** The hash of the beta-front.mjs the front service was last started on. */
    front: path.join(root, 'front.json'),
    /** The beta's anvil launcher (anvilLauncher): present only once its pinned image is on the box. */
    anvil: path.join(root, 'anvil'),
    /** The stack settings the running stack was last launched with (BETA_STACK_SETTINGS); others, or none, restart it once. */
    settings: path.join(root, 'stack-settings'),
    /** The last commit that came up (`good`) and the moved commit that failed (`refused`), kept across rounds (#11029). */
    served: path.join(root, 'served.json'),
    /** Present while a move on demand is asked for (`beta-host.mjs move`); the next round uses it once. */
    moveNow: path.join(root, 'move-now'),
    /** Present while a move back is asked for (`beta-host.mjs back`): the commit and the bad one; the next round uses it once. */
    backTo: path.join(root, 'back-to.json'),
    /** Present while a tester asks the beta to keep the commit it serves (`beta-host.mjs keep`): { sha, until, by, at }. */
    keep: path.join(root, 'keep.json'),
    /** Present while one walk is opted in to the owner's wallet provider (`beta-host.mjs owner-walk <email>`): that email. */
    ownerWalk: path.join(root, 'owner-walk'),
  };
}

/**
 * Seconds between the beta's TEST market cycles, and between its lake captures: its book stays quoted and its price
 * moves, without the journeys' 8 s and 2 s churn.
 */
const BETA_CADENCE_SECONDS = 300;

/**
 * The venue the beta's trade desks run on: Hyperliquid's test network, live, with TEST funds only (#10603, the beta
 * posture #10217), behind the same HTTP venue protocol as every venue (local-test-venue.mjs serveHyperliquidVenue). The
 * customer's own wallet signs; the venue holds no key. Without it the desks ran on the stack's stand-in venue.
 */
const BETA_USER_VENUE = 'hl-testnet';

/**
 * The beta's ceiling on signatures at the owner's paid wallet provider in one calendar month (UTC): 400, inside the
 * owner's recorded monthly budget for one beta service (project-state#4094). Blank (null), svc-protocol refuses every
 * signature there (`wallet.paid_signature_ceiling_unset`) and the beta stays on the TEST provider (BETA_WALLET_PROVIDER).
 */
export const BETA_PAID_SIGNATURES_PER_MONTH = 400;

/**
 * Where the beta makes each new tester's wallet, and the one place to switch it (#11092). `test`: the labelled TEST
 * provider the stack runs on loopback, which spends nothing outside. `turnkey`: the owner's wallet provider, with his
 * keys from the box's sealed vendors.local.json (a start without that file refuses, naming it). Its free plan's 25
 * signatures a month went on our own walks, so the beta ran the TEST provider until the paid-signature ceiling was set,
 * and while it does the TEST mailbox refuses every new invitee (invitesRefused), so wave 0 cannot start on the stand-in.
 * With the ceiling set this reads `turnkey`, on the owner's paid plan (project-state#4094), and one walk passes on it
 * before the first invite. A tester's existing wallet keeps signing where it was made, which
 * svc-protocol's status names for that wallet. `beta-host.mjs status` names the provider on.
 *
 * On `turnkey` only invited testers' new wallets are made there (#11567): an account an automated walker signs up
 * (its email starts with AGENTS_INVITE_PREFIX, beta-invited.mjs) gets its wallet at the TEST provider, which keeps
 * serving, so our own walks spend nothing at the paid provider; `beta-host.mjs owner-walk <email>` opts the one walker
 * account with that email in to the owner's provider. Every signature prepared for a wallet there spends one of the
 * calendar month's (UTC) BETA_PAID_SIGNATURES_PER_MONTH; past it svc-protocol and svc-trade prepare nothing. The beta
 * runs `turnkey` only once that ceiling is set: blank, it stays on the TEST provider and spends nothing there.
 */
export const BETA_WALLET_PROVIDER = walletProviderFor(BETA_PAID_SIGNATURES_PER_MONTH);

/** The provider the beta runs under a paid-signature `ceiling`: blank (null), the TEST provider; set, the owner's. */
function walletProviderFor(ceiling) {
  return ceiling === null ? 'test' : 'turnkey';
}

/** Why a new invitee is refused on `provider`, or null when invites are open (the owner's provider is on). */
export function invitesRefused(provider = BETA_WALLET_PROVIDER) {
  return provider === 'turnkey'
    ? null
    : 'the beta is not open to new testers yet: its wallets are on the TEST wallet provider until the owner opens the invites (#11092)';
}

const PROVIDER_WORDS = { test: 'the TEST provider', turnkey: "the owner's wallet provider" };

/**
 * The beta's own stack settings, which a running stack takes only when started whole (settingsChanged): its public
 * name as the origin of what testers sign, its venue, no TEST listings on svc-trade's board, and svc-ops' labelled TEST
 * valuation price list. A passkey or wallet message signed on https://beta.intafaced.com names that origin, which the
 * front cannot rewrite; with only the stack's localhost origins every sign-in passkey, every TEST wallet approval and
 * Connect to the venue (protocol.wallet_session_origin_unlisted) failed there. The journeys' TEST markets
 * (an untraded book, a shut session, a delisting, a new listing no one quotes) are fixtures for a step, not markets a
 * tester can use; the beta showed TWIN/USDC's empty coin page from its markets list (#10599). The rows stay in the
 * database; the beta's markets are the quoted ones. Without `LOCAL_STACK_VALUATION_PRICES=test`, svc-ops leaves
 * `valuation.prices` unpublished (`valuation.prices_unset`), so Home and Money show "No total" even after an invited
 * tester's 1,000 TEST USDC sits in their TEST partner account (#10632); with it, svc-ops publishes the ops profile's
 * labelled TEST price list (`test: true`, refused outside dev/test) so Home and Money total the partner balance.
 * `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET` is BETA_WALLET_PROVIDER, below.
 * `LOCAL_STACK_CUSTODY_LAYER=off` starts svc-ledger, svc-bank, svc-pay, svc-trade and svc-matching with the custody layer
 * off together, as the launch build runs them (docs/adr/2026-11-10-launch-money-model.md): our own order book is off, the
 * ledger holds no tester's money, and a tester's money is where launch keeps it, at the TEST partner and in their own
 * wallet on the venue's test network (#11019). The TEST funds check fails a process that runs it otherwise (BETA_CUSTODY).
 * The value is launch's, read from its one home, which CI's launch-desk journeys read too (launch-custody.mjs, #11077).
 * `LOCAL_STACK_PROFILE=launch-desk` starts only the launch desk's services (tooling/scripts/local-stack-profile.mjs), not
 * every service of the stack: each is a failure point while testers are on and takes memory on a box shared with
 * builders. A room whose service is off says it is not connected here (#11075).
 * `LOCAL_STACK_CHAIN_HISTORY=3600` keeps the TEST chain's last hour of block states (it mines one a second) instead of
 * every block's: unbounded, the chain held 26 GB of the box's memory after 21 hours (local-test-chain.mjs anvilArgs).
 * `LOCAL_STACK_WS_MAX_CONNECTIONS` and `LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS` size svc-ws for a room (#12400): 50
 * testers on one network, 4 tabs each, at most 2 sockets a tab (a desk tab on the venue opens none, measured 2 Dec; a
 * chart on one of our own markets opens its trades and candle streams) is 400 sockets from one address, and a reconnect
 * wave opens them all again before the old ones close: 800. The TEST profile's 64 per address and 200 per hub refused
 * the room's 65th socket, and its storm ban then shut the whole network out for 20 s. Both are BETA_WS_SOCKETS; the
 * ban stays on, since the room never reaches the cap (beta-sockets.test.mjs).
 * `LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS` is BETA_VENUE_CONNECTION_TTL_SECONDS, below.
 */
const BETA_WS_SOCKETS = '1000';
/**
 * A tester's signed venue connection lasts a day (TEST), not the journeys' one minute: on the minute, the room read
 * "Connection expired" at the time it was signed (#14305). svc-protocol takes 30 s to 30 days.
 */
const BETA_VENUE_CONNECTION_TTL_SECONDS = '86400';
const betaStackSettings = (ceiling) =>
  Object.freeze({
    LOCAL_STACK_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    LOCAL_STACK_USER_VENUE: BETA_USER_VENUE,
    // The stack reaches the live test network only with this beside hl-testnet; builders' stacks on this box lack it (#11061).
    LOCAL_STACK_LIVE_TEST_NETWORK: 'on',
    // The desk's public outside sources (coin facts, headlines, option quotes): the beta's alone, never a CI run's.
    LOCAL_STACK_DESK_OUTSIDE_SOURCES: 'on',
    LOCAL_STACK_TEST_MARKETS: 'off',
    LOCAL_STACK_VALUATION_PRICES: 'test',
    LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: walletProviderFor(ceiling),
    LOCAL_STACK_EMBEDDED_WALLET_WALKERS: AGENTS_INVITE_PREFIX,
    ...(ceiling === null ? {} : { LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: String(ceiling) }),
    LOCAL_STACK_CUSTODY_LAYER: LAUNCH_CUSTODY_LAYER,
    LOCAL_STACK_PROFILE: 'launch-desk',
    LOCAL_STACK_CHAIN_HISTORY: '3600',
    LOCAL_STACK_WS_MAX_CONNECTIONS: BETA_WS_SOCKETS,
    LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS: BETA_WS_SOCKETS,
    LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: BETA_VENUE_CONNECTION_TTL_SECONDS,
  });
const BETA_STACK_SETTINGS = betaStackSettings(BETA_PAID_SIGNATURES_PER_MONTH);
/** The custody switch every process of the beta stack runs (BETA_STACK_SETTINGS), as launch does. */
export const BETA_CUSTODY = BETA_STACK_SETTINGS.LOCAL_STACK_CUSTODY_LAYER;
/**
 * The one walker account opted in to the owner's wallet provider: the email in paths.ownerWalk, which must be an
 * automated walker's (it starts with AGENTS_INVITE_PREFIX) at local-test.invalid. Null when none is opted in.
 */
export function ownerWalkEmail(paths) {
  let raw;
  try {
    raw = fs.readFileSync(paths.ownerWalk, 'utf8');
  } catch {
    return null;
  }
  return walkerEmail(raw);
}

/** `raw` as a walker's TEST email, lowercased, or null when it is not one. */
function walkerEmail(raw) {
  const email = String(raw ?? '')
    .trim()
    .toLowerCase();
  return email.startsWith(AGENTS_INVITE_PREFIX) && /^[a-z0-9._-]{1,120}@local-test\.invalid$/.test(email) ? email : null;
}

/**
 * BETA_STACK_SETTINGS (under the paid-signature `ceiling`), with the opted-in walk's email when there is one: a change of
 * it restarts the stack whole.
 */
export function stackSettings(paths, ceiling = BETA_PAID_SIGNATURES_PER_MONTH) {
  const settings = betaStackSettings(ceiling);
  const email = ownerWalkEmail(paths);
  return email ? { ...settings, LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK: email } : settings;
}

const settingsLine = (paths, ceiling) =>
  Object.entries(stackSettings(paths, ceiling))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');

/**
 * The environment every stack command of the beta runs with: its slot and its state folder, and the settings of a
 * stack no journey runs on (project-state #3857: idle, the beta used about 1.6 cores): its services record no code
 * reach, and its TEST market re-quotes and its lake captures every BETA_CADENCE_SECONDS. Its database keeps crash
 * durability, so a box restart keeps the testers' accounts (#10352).
 */
export const stackEnv = (paths, env = process.env, hasAnvil = fs.existsSync(paths.anvil), ceiling = BETA_PAID_SIGNATURES_PER_MONTH) => ({
  ...env,
  ...(hasAnvil && !env.LOCAL_STACK_ANVIL_BIN ? { LOCAL_STACK_ANVIL_BIN: paths.anvil } : {}),
  LOCAL_STACK_SLOT: String(BETA_SLOT),
  LOCAL_STACK_STATE: paths.state,
  LOCAL_STACK_CODE_REACH: 'off',
  // A service restarts onto changed launch settings, not only onto a new build: a tooling-only commit otherwise never
  // reached the running svc-trade (#11041: #11230's minute-long sweep kept the 3 s one).
  LOCAL_STACK_RESTART_ON_SETTINGS: 'on',
  LOCAL_STACK_PG_DURABLE: '1',
  LOCAL_STACK_MARKET_INTERVAL: String(BETA_CADENCE_SECONDS),
  LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS: String(BETA_CADENCE_SECONDS),
  // The beta's Customer build shows only rooms finished in Volt (apps/customer/src/app/beta-volt.ts).
  INTAFACED_BETA_VOLT_ONLY: '1',
  // Its builds run in their own scope at a builder's weight, not the unit's 1000 (#12926; build-scope.mjs).
  LOCAL_STACK_BUILD_SCOPE: 'low',
  ...stackSettings(paths, ceiling),
});

/**
 * Whether the running stack must restart whole onto BETA_STACK_SETTINGS: its marker (paths.settings, written after a
 * launch that exits 0) names other settings or none. A stack update restarts svc-trade only when backend source moved,
 * so a changed setting alone would never reach it.
 */
function settingsChanged(paths, ceiling) {
  try {
    return fs.readFileSync(paths.settings, 'utf8').trim() !== settingsLine(paths, ceiling);
  } catch {
    return true;
  }
}

/**
 * Whether the beta's database was last served by an svc-ledger on another custody switch than BETA_CUSTODY: its process
 * record (run/processes.json; unrecorded reads `on`, local-test-state.mjs custodyLayerOf) names it. Read before the stop.
 */
function bookOnOtherCustody(paths, custody = BETA_CUSTODY) {
  const ledger = readJson(path.join(paths.state, 'run', 'processes.json'), {})?.ledger;
  if (!ledger || !fs.existsSync(path.join(paths.state, 'data', 'postgres'))) return null;
  const layer = ledger.custodyLayer ?? 'on';
  return layer === custody ? null : layer;
}

/**
 * Moves the stopped stack's data folder aside, never deleting it, so the stack starts on a fresh database: an svc-ledger
 * started custody off refuses to boot while a customer account holds a balance (crates/svc-ledger/src/boot.rs,
 * ledger.custody_layer_open_balances), and the beta's book, run custody on until #11019, holds its testers' TEST grants
 * and its TEST market's accounts. Launch's ledger starts empty the same way. The state folder keeps everything else (the
 * screening and vendor files, the secrets); founders.json and operators.json, whose accounts are then gone, are moved
 * aside by the start and a fresh pair is enrolled (local-test-db-state.mjs). Invited testers sign up again on their
 * same invite; their TEST money is the partner's and their own testnet wallet's. Returns the round.log line.
 */
function moveBookAside(paths, layer, now = new Date()) {
  const from = path.join(paths.state, 'data');
  const to = path.join(
    paths.state,
    `data-custody-${layer}-${now
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z')}`,
  );
  fs.renameSync(from, to);
  return `custody: the database was served custody ${layer}, so it is kept at ${to} and the stack starts on a fresh one (custody ${BETA_CUSTODY})`;
}

/**
 * The TEST chain's anvil on the beta: the journeys' `docker run` launcher (.github/actions/journey-runner, "Get an anvil
 * launcher") on a newer pinned foundry image than theirs. The box has no anvil of its own, and without one the stack
 * starts no TEST chain: svc-indexer is not started and svc-protocol keeps no node, so /dex, /chain, /protocol and
 * /dex/pools only ever said "didn't answer" or "Checking network…" (#10305). Host network, so anvil binds the loopback
 * port the stack names; the stack's stop signals the client, which passes it to the container (--init, --rm).
 * v1.9.0, not the journeys' v1.5.1: on v1.5.1 `--prune-history N` still grows without bound when blocks come by interval
 * mining (the beta mines one a second, svc-protocol's seed): the beta's chain held 4.0 GB of memory and 4.9 GB of swap
 * after 13 hours with 50 accounts in its state, gaining about 3 GB an hour. On v1.9.0 the same history stays flat at tens
 * of MB. A journey's stack lives minutes, so the journeys keep v1.5.1.
 */
export const ANVIL_IMAGE = 'ghcr.io/foundry-rs/foundry:v1.9.0';
/** Docker labels placed on every TEST-chain container this beta's anvil launcher starts (#12445). */
export const ANVIL_DIR_LABEL = 'intafaced.beta.anvil';
export const ANVIL_SLOT_LABEL = 'intafaced.beta.slot';

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

export const anvilLauncher = (paths, image = ANVIL_IMAGE, slot = BETA_SLOT) => {
  const dir = path.resolve(path.dirname(paths.anvil));
  return (
    '#!/bin/sh\n' +
    `exec docker run --rm --init --network host --label ${shQuote(`${ANVIL_DIR_LABEL}=${dir}`)} --label ${shQuote(`${ANVIL_SLOT_LABEL}=${slot}`)} ${image} "anvil $*"\n`
  );
};

/**
 * Puts the launcher in place once its image is on the box (pulled when missing), and returns the round.log line and
 * whether the launcher is new or changed (`fresh`): a stack already running with no chain has started svc-protocol,
 * svc-indexer's absence and every other service's chain settings without one, and a running chain keeps the image it was
 * started on, so the round restarts the stack once onto the launcher. With no
 * docker or a failed pull the launcher is removed, so the stack starts as before, with no TEST chain, rather than failing
 * its launch on a chain that cannot start.
 */
export function ensureAnvil(paths, sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 15 * 60_000 })) {
  const have = sh('docker', ['image', 'inspect', '--format', '{{.Id}}', ANVIL_IMAGE]).status === 0;
  const pulled = have || sh('docker', ['pull', '--quiet', ANVIL_IMAGE]).status === 0;
  if (!pulled) {
    fs.rmSync(paths.anvil, { force: true });
    return { line: `anvil: no ${ANVIL_IMAGE} (docker missing or the pull failed); the stack starts with no TEST chain`, fresh: false };
  }
  const text = anvilLauncher(paths);
  const fresh = !fs.existsSync(paths.anvil) || fs.readFileSync(paths.anvil, 'utf8') !== text;
  if (fresh) fs.writeFileSync(paths.anvil, text);
  fs.chmodSync(paths.anvil, 0o755);
  return { line: `anvil: ${ANVIL_IMAGE} ${have ? 'on the box' : 'pulled'}; the stack runs its TEST chain with ${paths.anvil}`, fresh };
}

/** Whether this beta stack's own TEST chain supervisor (`local-test-chain.mjs serve`) is still alive. */
export function chainAlive(paths, { readRecord = readJson, readIdentity = readProcessIdentity } = {}) {
  const rec = readRecord(path.join(paths.state, 'run', 'processes.json'), null)?.chain;
  return Boolean(rec && processRecordMatches(rec, readIdentity(rec.pid)));
}

/**
 * Stops leftover TEST-chain anvil containers left behind after the beta host or `local-test-chain.mjs` died (#12445).
 * Containers are owned by dockerd and outlive a SIGKILL/earlyoom of the systemd unit (`KillMode=process`), holding the
 * beta slot's anvil ports so the next round refuses them as unknown processes. Only containers labelled with both this
 * beta's anvil directory and its slot are stopped, and never while this stack's `chain` process is alive; any stranger's
 * process or container on the port stays untouched and still refuses the launch.
 */
export function stopLeftoverAnvils(
  paths,
  {
    sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 }),
    alive = () => chainAlive(paths),
    slot = BETA_SLOT,
  } = {},
) {
  if (alive()) return { stopped: [], line: null };
  const dir = path.resolve(path.dirname(paths.anvil));
  const listed = sh('docker', [
    'ps',
    '-aq',
    '--filter',
    `label=${ANVIL_DIR_LABEL}=${dir}`,
    '--filter',
    `label=${ANVIL_SLOT_LABEL}=${slot}`,
  ]);
  if (listed.status !== 0) return { stopped: [], line: null };
  const ids = String(listed.stdout ?? '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) return { stopped: [], line: null };
  const rm = sh('docker', ['rm', '-f', ...ids]);
  if (rm.status !== 0) {
    const removed = String(rm.stdout ?? '')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const err = String(rm.stderr ?? '').trim();
    return {
      stopped: removed,
      line: `anvil: could not stop leftover TEST chain container(s) on slot ${slot} (${ids.join(', ')})${err ? `: ${err}` : ''}`,
    };
  }
  return {
    stopped: ids,
    line: `anvil: stopped ${ids.length} leftover TEST chain container(s) on slot ${slot} (${ids.join(', ')})`,
  };
}

// ── The TEST funds check ────────────────────────────────────────────────────

const NO_HOSTS = new Set();

/**
 * The beta's own public host, the one host off loopback this box's beta passes: the tunnel brings it back to this stack's
 * own loopback, so an address on it reaches nothing else. The stack's TEST owner values name it (the help centre on the
 * official-channel list, J-identity-13 #1). Any other host, a sibling name on the same domain included, still fails.
 */
export const BETA_OWN_HOSTS = Object.freeze(new Set([new URL(PUBLIC_ORIGIN).host]));

/**
 * What this box's beta round passes off the machine: its own public host, and the one node its TEST wallet provider reads
 * the venue's network on (local-test-venue.mjs HL_TESTNET_WALLET_NODE, set on the live test network only, #11353). Each by
 * exact match. Without the node every main after #11360 was refused and stopped (#11417).
 */
export const BETA_ROUND_HOSTS = Object.freeze(new Set([...BETA_OWN_HOSTS, new URL(HL_TESTNET_WALLET_NODE.url).host]));

/**
 * The public test networks' hosts a hosted beta may reach (#10208), each exactly: the Hyperliquid test network's API
 * (packages/venue-hyperliquid HL_TESTNET_API_URL), the Base Sepolia RPC, and the Arbitrum Sepolia RPC the TEST wallet
 * provider reads the venue's network on (local-test-venue.mjs HL_TESTNET_WALLET_NODE, #11353). A host is allowed only by an exact match,
 * never a suffix, so `sepolia.base.org.attacker.net` is a finding. Adding a test network here is the only way to open
 * one; a mainnet, a bank or a card rail never goes on it.
 */
export const HOSTED_TEST_NETWORK_HOSTS = Object.freeze(['api.hyperliquid-testnet.xyz', 'sepolia.base.org', 'sepolia-rollup.arbitrum.io']);

/**
 * The exact allow list for a hosted beta: the test networks' hosts and the beta's own host, nothing else. `betaHost`
 * must be one plain DNS name (no scheme, port, path or wildcard); anything else throws, so the check never runs open.
 */
export function hostedAllowList(betaHost) {
  const host = String(betaHost ?? '')
    .trim()
    .toLowerCase();
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  if (!new RegExp(`^${label}(?:\\.${label})+$`).test(host))
    throw new Error(`beta: the hosted beta's host must be one plain DNS name like beta.example.com, not "${betaHost ?? ''}"`);
  return new Set([...HOSTED_TEST_NETWORK_HOSTS, host]);
}

/**
 * Every address in one process environment that names a host other than this machine, as `{ key, scheme, host }`. A
 * value is read for every `scheme://[user@]host` in it (a list of URLs counts each one). `allow` (a hosted beta's
 * `hostedAllowList`) adds hosts that pass by exact match; without it only this machine and reserved names pass. The
 * value itself is never returned: environments hold the stack's secrets.
 */
export function outsideAddresses(entries, allow = NO_HOSTS) {
  const out = [];
  for (const [key, value] of entries) {
    for (const m of String(value).matchAll(/\b([a-z][a-z0-9+.-]*):\/\/(?:[^/\s@"',;]*@)?(\[[^\]]+\]|[^/\s:,;"'?#]+)/gi)) {
      const host = m[2].toLowerCase();
      if (!LOOPBACK.has(host) && !reservedHost(host) && !allow.has(host)) out.push({ key, scheme: m[1].toLowerCase(), host });
    }
  }
  return out;
}

/** A /proc environ file's NUL-separated `KEY=value` list as entries. */
export const environEntries = (text) =>
  text
    .split('\0')
    .filter(Boolean)
    .map((kv) => {
      const i = kv.indexOf('=');
      return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)];
    });

/** A /proc/net/tcp or tcp6 address (hex, the kernel's byte order) as text: `0.0.0.0`, `127.0.0.1`, `::`, `::ffff:…`. */
export function procHost(hex) {
  const words = hex.match(/.{8}/g).map((w) => w.match(/../g).reverse().join(''));
  if (words.length === 1)
    return words[0]
      .match(/../g)
      .map((b) => parseInt(b, 16))
      .join('.');
  const all = words.join('').toLowerCase();
  if (/^0{32}$/.test(all)) return '::';
  if (/^0{31}1$/.test(all)) return '::1';
  if (/^0{20}ffff/.test(all)) return `::ffff:${procHost(hex.slice(24))}`;
  return all.match(/.{4}/g).join(':');
}

/** One /proc/net/tcp or tcp6 table's listening sockets (state 0A), as `{ inode, host, port }`. */
export function listeningSockets(text) {
  const out = [];
  for (const line of String(text).split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[3] !== '0A') continue;
    const [hex, port] = f[1].split(':');
    out.push({ inode: f[9], host: procHost(hex), port: parseInt(port, 16) });
  }
  return out;
}

/** Is a listen address this machine only? */
const loopbackListen = (host) => host.startsWith('127.') || host === '::1' || host.startsWith('::ffff:127.');

/**
 * The TEST funds check on one stack. `records` are the stack's processes ({ name: { pid } }, run/processes.json);
 * `readEnviron(pid)` gives a process's environ text or null; `readListeners(pid)` its listening sockets
 * (`{ host, port }`) or null; `page` is the Customer page's HTML or null. A listener on any address but loopback is a
 * finding: the home network could reach it (#10244). With `custody` (`on` or `off`), each process the stack recorded a
 * custody switch for, svc-ledger always (unrecorded reads `on`, local-test-state.mjs custodyLayerOf), must run that switch
 * (#11019). Returns `{ ok, lines }`, one line per finding or pass, naming keys and hosts, never a value.
 */
export function fundsCheck({ records, readEnviron, readListeners = () => null, page, allow = NO_HOSTS, custody = null }) {
  const findings = [];
  const passes = [];
  const named = Object.entries(records ?? {}).filter(([, r]) => Number.isInteger(r?.pid));
  if (named.length === 0) findings.push('no process: the stack is not running, so nothing could be read');
  let read = 0;
  let clean = 0;
  const running = [];
  for (const [name, r] of named) {
    const text = readEnviron(r.pid);
    if (text == null) continue; // a process that has ended holds no route
    read++;
    running.push(name);
    const outside = outsideAddresses(environEntries(text), allow);
    if (outside.length === 0) clean++;
    const off = allow.size ? 'off this machine and the hosted allow list' : 'off this machine';
    for (const a of outside) findings.push(`${name} (pid ${r.pid}): ${a.key} names ${a.scheme}://${a.host}, ${off}`);
    for (const l of readListeners(r.pid) ?? []) {
      if (!loopbackListen(l.host)) findings.push(`${name} (pid ${r.pid}): listens on ${l.host} port ${l.port}, reachable off this machine`);
    }
  }
  if (named.length && read === 0) findings.push('no running process could be read');
  if (custody && named.length) {
    const carriers = named.filter(([name, r]) => name === 'ledger' || r.custodyLayer !== undefined);
    const unlike = carriers.filter(([, r]) => (r.custodyLayer ?? 'on') !== custody);
    for (const [name, r] of unlike)
      findings.push(
        `${name} (pid ${r.pid}): runs LEDGER_CUSTODY_LAYER ${r.custodyLayer ?? 'unrecorded (on)'}, not ${custody} as launch does`,
      );
    if (!carriers.some(([name]) => name === 'ledger')) findings.push('no svc-ledger record: its custody switch could not be read');
    else if (unlike.length === 0)
      passes.push(`${carriers.map(([name]) => name).join(', ')}: LEDGER_CUSTODY_LAYER ${custody}, as launch runs it`);
  }
  const where = allow.size ? 'this machine, a reserved name or the hosted allow list' : 'this machine or a reserved name';
  if (clean) passes.push(`${clean} of ${read} running processes: every address in their environments is ${where}`);
  if (read) passes.push(`the ${read} running processes: ${running.join(', ')}`);
  if (page == null) findings.push('the Customer page did not answer');
  else if (!page.includes(BANNER_MARK)) findings.push(`the Customer page lacks the TEST banner ("${BANNER_MARK}")`);
  else passes.push(`the Customer page carries the TEST banner ("${BANNER_MARK}")`);
  return { ok: findings.length === 0, lines: [...findings.map((f) => `FAIL ${f}`), ...passes.map((p) => `ok   ${p}`)] };
}

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const readEnviron = (pid) => {
  try {
    return fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
  } catch {
    return null;
  }
};
/** One process's listening TCP sockets, from its socket fds and the kernel's tables, or null once it has ended. */
export const readListeners = (pid) => {
  let inodes;
  try {
    inodes = new Set(
      fs
        .readdirSync(`/proc/${pid}/fd`)
        .map((fd) => {
          try {
            return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1];
          } catch {
            return undefined; // an fd closed while it was read
          }
        })
        .filter(Boolean),
    );
  } catch {
    return null;
  }
  const tables = ['tcp', 'tcp6'].map((t) => {
    try {
      return fs.readFileSync(`/proc/${pid}/net/${t}`, 'utf8');
    } catch {
      return '';
    }
  });
  return tables.flatMap(listeningSockets).filter((l) => inodes.has(l.inode));
};
function getText(url, { refusals = false } = {}) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 10_000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(res.statusCode === 200 || refusals ? body : null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
  });
}

async function checkStack(state, link, allow = NO_HOSTS, custody = null) {
  const records = readJson(path.join(state, 'run', 'processes.json'), {});
  return fundsCheck({ records, readEnviron, readListeners, page: await getText(link), allow, custody });
}

// ── Readied: what a tester sees first ───────────────────────────────────────

/**
 * Is the stack readied for a tester (custody on; custody off reads venueReadied), from the two public reads Home and Markets make (`/api/v1/markets`, `/api/v1/tickers`,
 * either text or null)? Right after a restart the stack answered while it listed only the TEST pairs with blank prices and
 * Home showed "Prices can't be loaded" (#10299). Readied: a market that is not a TEST pair has a last price.
 */
export function readied({ markets, tickers }) {
  let list;
  let prices;
  try {
    list = JSON.parse(markets ?? '');
    prices = JSON.parse(tickers ?? '');
  } catch {
    return { ok: false, why: 'the market list or the prices did not answer' };
  }
  if (!Array.isArray(list) || !prices || typeof prices !== 'object')
    return { ok: false, why: 'the market list or the prices did not answer' };
  const priced = list.filter((m) => m && m.test !== true && Number.isFinite(Number.parseFloat(prices[m.symbol]?.last)));
  return priced.length
    ? { ok: true, why: `${priced.length} of ${list.length} markets have a price` }
    : { ok: false, why: `none of ${list.length} markets that are not TEST pairs has a price yet` };
}

/**
 * Readied with custody off (BETA_CUSTODY, #11019): our own order book is off, so every one of its markets reads REFUSED
 * with no price, as at launch, and the tester trades on the venue. Readied: the venue's own prices
 * (`/api/v1/venue/tickers`, svc-trade's public read of the venue's book and tape, text or null) give a market a last price.
 */
export function venueReadied(text) {
  let read;
  try {
    read = JSON.parse(text ?? '');
  } catch {
    return { ok: false, answered: false, why: "the venue's prices did not answer" };
  }
  // `answered`: svc-trade replied with its own read, so the stack is serving and only the venue's prices are missing
  // (#12396): sign-up, wallet and money need no venue price, so the beta stays up with a notice.
  if (!read || typeof read !== 'object') return { ok: false, answered: false, why: "the venue's prices did not answer" };
  const rows = typeof read.value === 'object' && read.value ? Object.values(read.value) : null;
  // Only svc-trade's own refusal (a `trade.` code) is the stack serving; any other error (the edge, sign-in) is not, nor is
  // a stack whose venue door is off. svc-trade's own code is `intafacedCode`; `code` beside it is the ccxt name (#12700).
  const code = read.intafacedCode ?? read.code ?? null;
  if (!rows)
    return {
      ok: false,
      answered: String(code ?? '').startsWith('trade.') && code !== 'trade.user_venue_off',
      why: `the venue's prices did not answer (${code ?? 'no value'})`,
    };
  const priced = rows.filter((t) => Number.isFinite(Number.parseFloat(t?.last)));
  return priced.length
    ? { ok: true, answered: true, why: `${priced.length} of ${rows.length} of the venue's markets (${read.venueId}) have a price` }
    : { ok: false, answered: true, why: `none of the venue's ${rows.length} markets has a price yet` };
}

export async function readiedNow(link, custody = BETA_CUSTODY) {
  if (custody === 'off') return venueReadied(await getText(`${link}api/v1/venue/tickers`, { refusals: true }));
  const [markets, tickers] = await Promise.all([getText(`${link}api/v1/markets?limit=500`), getText(`${link}api/v1/tickers?limit=500`)]);
  return readied({ markets, tickers });
}

/** How long a round waits, after the launch and the TEST funds check pass, for the stack to be readied. */
export const READY_WAIT_MS = 5 * 60_000;
const READY_EVERY_MS = 10_000;

// ── The TEST mailbox page ───────────────────────────────────────────────────

/**
 * The outbox file's rows of the last `hours`, newest first, at most `max`: `{ purpose, email, expires, code, link }`. With
 * `viewer`, only that viewer's rows (viewerRows), filtered before the cap: the newest 60 of everyone's mail once held
 * none of a tester's own when many signed up at once (#12399).
 */
export function mailboxRows(text, { now = Date.now(), hours = 24, max = 60, viewer } = {}) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('LOCAL-TEST ')) continue;
    const field = (k) => new RegExp(`\\b${k}=(\\S+)`).exec(line)?.[1] ?? null;
    const expires = field('expires');
    const at = expires ? Date.parse(expires) : NaN;
    if (Number.isFinite(at) && at < now - hours * 3600_000) continue;
    rows.push({ purpose: field('purpose'), email: field('email'), expires, code: field('code'), link: field('link') ?? field('freeze') });
  }
  return (viewer === undefined ? rows : viewerRows(rows, viewer)).reverse().slice(0, max);
}

/** The rows a viewer may see: mail to TEST addresses whose local part is their token, or it, a dot and more. A token
 * holds no dot (beta-front.mjs viewerToken), so one viewer's token is never the start of another's addresses. */
export function viewerRows(rows, token) {
  if (!token) return [];
  return rows.filter((r) => {
    const local = String(r.email ?? '')
      .toLowerCase()
      .split('@')[0];
    return local === token || local.startsWith(`${token}.`);
  });
}

/** The mailed codes a tour may fill (beta-front.mjs TOUR_CODE_PATH): the sign-up, sign-in and new-device codes. */
const TOUR_CODE_PURPOSES = Object.freeze(['signup-code', 'login-code', 'new-device-code']);

/**
 * The one code the tour fills (#14350): of `viewer`'s own rows (viewerRows, the rows their mailbox page shows), the newest
 * still-unexpired code mailed for one of `purposes`; null for anything else, and always null without a viewer.
 */
function tourCode(text, viewer, purposes, now = Date.now()) {
  const wanted = [].concat(purposes).filter((p) => TOUR_CODE_PURPOSES.includes(p));
  if (!viewer || wanted.length === 0) return null;
  const row = mailboxRows(text, { now, hours: 0, max: Infinity, viewer }).find(
    (r) => wanted.includes(r.purpose) && /^\d{4,12}$/.test(r.code ?? '') && Date.parse(r.expires) > now,
  );
  return row ? { purpose: row.purpose, email: row.email, code: row.code, expires: row.expires } : null;
}

/**
 * The one code the front fills for a viewer who signs up or in with the email Cloudflare Access verified (#14902,
 * beta-front.mjs OWN_CODE_PATH): the newest still-unexpired code mailed to exactly that address for one of `purposes`;
 * null without that address. No TEST address's code is ever answered here (those stay on the mailbox page and the tour).
 */
function ownCode(text, email, purposes, now = Date.now()) {
  const wanted = [].concat(purposes).filter((p) => TOUR_CODE_PURPOSES.includes(p));
  if (!email || wanted.length === 0) return null;
  const row = mailboxRows(text, { now, hours: 0, max: Infinity }).find(
    (r) =>
      String(r.email ?? '').toLowerCase() === email &&
      wanted.includes(r.purpose) &&
      /^\d{4,12}$/.test(r.code ?? '') &&
      Date.parse(r.expires) > now,
  );
  return row ? { purpose: row.purpose, code: row.code, expires: row.expires } : null;
}

/** The Access email the front named beside `viewer` (OWN_EMAIL_HEADER), only when it is that viewer's own; else null. */
function ownEmailOf(header, viewer) {
  const email = String(header ?? '')
    .trim()
    .toLowerCase();
  return email && viewer !== undefined && viewerToken(email) === String(viewer) ? email : null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * What a viewer's mailbox leads with (#11217): the address to sign up with, a control that copies it, and the way back to
 * the app. Only that address's mail reaches this page, and the front refuses a sign-up with any other.
 */
function signUpLead(viewer, link) {
  const address = `${String(viewer).replace(/[^a-z0-9-]/g, '')}.1@local-test.invalid`;
  return `<section class="lead"><p class="big">Sign up with <code id="signup-address">${esc(address)}</code></p>
<p><button type="button" id="copy-address">Copy</button> <a href="${esc(link)}">Back to the beta</a></p>
<p>Use it on the beta's Sign up page; its code appears below. Or sign up with the email you signed in to the beta with: its code is filled in for you, and never shows here.</p></section>
<script>document.getElementById('copy-address').onclick=function(){navigator.clipboard.writeText(${JSON.stringify(address)}).then(()=>{this.textContent='Copied'})}</script>`;
}

export function mailboxPage(rows, { link = BETA_LINK, status = null, viewer = null } = {}) {
  const body = rows.length
    ? rows
        .map(
          (r) =>
            `<tr><td>${esc(r.purpose)}</td><td>${esc(r.email)}</td><td class="code">${r.code ? esc(r.code) : r.link ? `<a href="${esc(new URL(r.link.replace(/^\//, ''), link))}">open the link</a>` : ''}</td><td>${esc(r.expires)}</td></tr>`,
        )
        .join('\n')
    : '<tr><td colspan="4">No mail yet. Sign up in the app, then reload this page.</td></tr>';
  const state = status
    ? `<p>Beta: ${esc(status.state)}${status.sha ? ` on main ${esc(status.sha.slice(0, 9))}` : ''}${status.mainAt && status.sha && status.mainAt !== status.sha ? ` (main is at ${esc(status.mainAt.slice(0, 9))}${status.why ? '' : '; the beta moves to it in its next round'})` : ''}${status.why ? `: ${esc(status.why)}` : ''}${status.reason ? `: ${esc(status.reason)}` : ''}</p>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>TEST mailbox</title>
<style>body{background:#0b0b0b;color:#eee;font:16px/1.4 system-ui,sans-serif;margin:0;padding:1rem}h1{font-size:1.2rem}
.test{background:#F5A915;color:#0b0b0b;font-weight:600;padding:.3rem .6rem;display:inline-block}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #333;padding:.4rem;text-align:start;word-break:break-all}.code{font:600 1.3rem ui-monospace,monospace}a{color:#9cf}.lead{border:1px solid #F5A915;padding:.6rem 1rem;margin:1rem 0}.big{font-size:1.2rem}.lead code{font:600 1.1rem ui-monospace,monospace;word-break:break-all}button{font:inherit;padding:.3rem .9rem;margin-inline-end:1rem}</style></head>
<body><p class="test">TEST MAILBOX: test accounts only, not real mail</p>
${viewer ? signUpLead(viewer, link) : ''}<h1>Codes and links the beta app sent</h1>${state}
${viewer ? `<p>You see only mail to TEST addresses that start with <b>${esc(viewer)}</b>: that one, or it, a dot and anything, at local-test.invalid. Mail to any other address, your own email included, never arrives here.</p>` : ''}
<p><a href="${esc(link)}">Open the beta app</a>. This page reloads every 10 seconds.</p>
<table><thead><tr><th>What</th><th>To</th><th>Code</th><th>Expires</th></tr></thead><tbody>
${body}
</tbody></table></body></html>`;
}

/** The TEST mailbox page's server, on `port` (MAILBOX_PORT on the beta). */
export function serveMailbox(paths, port = MAILBOX_PORT, { walletProvider = BETA_WALLET_PROVIDER } = {}) {
  const closed = invitesRefused(walletProvider);
  const server = http.createServer((req, res) => {
    const viewer = req.headers['x-beta-viewer'];
    // Every invitee opens the mailbox for their sign-up code, so while invites are closed a viewer not already invited
    // (the agents' walk is) is refused here, never recorded, and so never approved or funded by the invited pass.
    // A tester removed with `revoke` (#12398) is refused, and so never recorded again.
    if (viewer !== undefined && readRevoked(paths.invited).has(String(viewer))) {
      const body = 'Your beta invite was removed.\n';
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    if (closed && viewer !== undefined && !readInvited(paths.invited).has(String(viewer))) {
      const body = `${closed}\n`;
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    let text = '';
    try {
      text = fs.readFileSync(path.join(paths.state, 'email-outbox.log'), 'utf8');
    } catch {}
    // A viewer the front passed on came through Cloudflare Access, so is on the invite list (beta-invited.mjs).
    // The viewer's own Access email, when the front named it (#14902): kept with their token, so its account is theirs.
    const own = ownEmailOf(req.headers[OWN_EMAIL_HEADER], viewer);
    if (viewer !== undefined && recordInvited(paths.invited, String(viewer), new Date(), own))
      log(paths, `mailbox: a new invited viewer, ${viewer}`);
    const url = new URL(req.url ?? '/', 'http://mailbox.invalid');
    if (url.pathname === '/code') {
      // The tour's one code (#14350), behind every gate above: only a named viewer's own newest code, never every row.
      // With `own=1`, the newest code mailed to the viewer's own Access email instead, and nothing else (#14902).
      const purposes = (url.searchParams.get('purpose') ?? '').split(',');
      const found =
        viewer === undefined
          ? null
          : url.searchParams.get('own') === '1'
            ? ownCode(text, own, purposes)
            : tourCode(text, String(viewer), purposes);
      const body = JSON.stringify(found ?? { code: null });
      res.writeHead(viewer === undefined ? 403 : found ? 200 : 404, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      });
      return void res.end(body);
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
    // Through the public front, each viewer sees only their own addresses' mail (beta-front.mjs VIEWER_HEADER); on the
    // box's own loopback, without the header, every row.
    res.end(
      mailboxPage(mailboxRows(text, { viewer: viewer === undefined ? undefined : String(viewer) }), {
        status: readJson(paths.status),
        viewer: viewer ?? null,
      }),
    );
  });
  server.on('error', (err) => log(paths, `mailbox: ${err.message}`));
  server.listen(port, '127.0.0.1');
  return server;
}

// ── One round ───────────────────────────────────────────────────────────────

/**
 * How many invited testers are on now: seen in the last INVITED_RECENT_MS on the mailbox or, on any request, through the
 * public front (beta-front.mjs seen.json), so a tester who signs in by passkey and never opens the mailbox holds the
 * beta too (#12399). The agents' own invite (agentsInvite: every walk and ready check signs in under it) is never a
 * tester, so their walks never hold main to the daily slot (#13948).
 */
export function testersOn(paths, now = Date.now()) {
  return [...readInvited(paths.invited, { seenSince: now - INVITED_RECENT_MS, seen: paths.seen })].filter((t) => !agentsInvite(t)).length;
}

function log(paths, line) {
  const stamped = `${new Date().toISOString()} ${line}`;
  console.log(stamped);
  try {
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.appendFileSync(paths.log, `${stamped}\n`);
  } catch {}
}

function writeStatus(paths, status, provider = BETA_WALLET_PROVIDER) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const tmp = `${paths.status}.${process.pid}.tmp`;
  fs.writeFileSync(
    tmp,
    `${JSON.stringify({ link: BETA_LINK, mailbox: MAILBOX_LINK, at: new Date().toISOString(), walletProvider: provider, invitesRefused: invitesRefused(provider), ...status }, null, 2)}\n`,
  );
  fs.renameSync(tmp, paths.status);
}

/** Where beta-limits.mjs reads the outside limits on the beta: the funded and invited files, the stack's venue log. */
const limitPaths = (paths) => ({
  testnet: paths.testnet,
  invited: paths.invited,
  venueLog: path.join(paths.state, 'logs', 'test-venue.log'),
  protocolLog: path.join(paths.state, 'logs', 'protocol.log'),
  backupRecord: backupPaths(paths.root).record,
});

/**
 * Read the beta's outside limits now (#11063) and keep them in status.json beside the round's own fields (`limits`,
 * `limitsLine`, `limitsAt`), so the walk's record, which carries status.json, carries them too. A limit that turns `warn`
 * is a line in round.log, once until it changes.
 */
export async function recordLimits(paths, deps = {}) {
  const limits = await readLimits(limitPaths(paths), {
    spotFree: liveDeps().spotFree,
    walletProvider: BETA_WALLET_PROVIDER,
    paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
    ...deps,
  });
  const s = readJson(paths.status, null);
  if (s) {
    const said = new Set((s.limits ?? []).filter((l) => l.state === 'warn').map((l) => l.line));
    for (const l of limits) if (l.state === 'warn' && !said.has(l.line)) log(paths, `limit: warn: ${l.line}`);
    const tmp = `${paths.status}.${process.pid}.tmp`;
    const next = { ...s, limits, limitsLine: limitsLine(limits), limitsAt: new Date().toISOString() };
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    fs.renameSync(tmp, paths.status);
  }
  return limits;
}

const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/** Run a command to its end, its output appended to the round log; resolves to its exit code. */
function run(paths, cmd, args, { cwd, env }) {
  return new Promise((resolve) => {
    const out = fs.openSync(paths.log, 'a');
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', out, out] });
    child.on('close', (code) => {
      fs.closeSync(out);
      resolve(code ?? 1);
    });
    child.on('error', () => resolve(127));
  });
}

/**
 * The daily slot (UTC, `HH:MM`) at which a beta with testers on it moves to main (#11029): 20:00 UTC, the small hours
 * where the testers are (04:00 in Bali). `BETA_MOVE_AT` sets another.
 */
export const BETA_MOVE_AT = '20:00';

/** The start of the latest daily slot at or before `now` (ms). */
export function slotStart(now, at = BETA_MOVE_AT) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(at));
  if (!m) throw new Error(`beta: BETA_MOVE_AT must be HH:MM in UTC, not "${at}"`);
  const d = new Date(now);
  const slot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Number(m[1]), Number(m[2]));
  return slot > now ? slot - 86_400_000 : slot;
}

/**
 * Whether a moved main may reach the beta now, and why (#11029). Each move restarts the stack and reloads every open
 * tab onto the updating page, so with testers on it (an invited viewer seen in the last 24 hours, beta-invited.mjs) main
 * moves once a day, at the first round after the slot, or on demand (`beta-host.mjs move`, for a fix testers need now).
 * With nobody seen lately it follows main each round (#10612, #11046). `testers` counts the recent viewers, `invited`
 * everyone ever invited. `why` reads after "moved to main <sha>" when due, alone when not.
 */
export function moveDue({ testers, invited = testers, now, updatedAt, at = BETA_MOVE_AT, asked = false }) {
  const last = slotStart(now, at);
  if (asked) return { due: true, why: 'on demand (beta-host.mjs move)' };
  if (!testers)
    return {
      due: true,
      why: invited ? `with each merge: ${invited} invited, none seen in the last 24 hours` : 'with each merge: nobody is invited yet',
    };
  const moved = Date.parse(updatedAt ?? '');
  if (!Number.isFinite(moved) || moved < last) return { due: true, why: `at the daily slot, ${at} UTC` };
  const who = `${testers} invited tester${testers === 1 ? '' : 's'} seen in the last 24 hours`;
  return { due: false, why: `${who}: main waits for the daily slot at ${at} UTC (beta-host.mjs move moves it now)` };
}

/**
 * What a round does, decided from what it found: 'blocked' (no screening file: build nothing), 'update' (main moved, a
 * move is due and main is not the refused commit: check out, install, launch) or 'launch' (launch the commit it has,
 * which restarts only what is down).
 */
export function decide({ screening, head, target, due = true, refused = null }) {
  if (!screening) return 'blocked';
  if (head === target || !due || target === refused) return 'launch';
  return 'update';
}

/**
 * Where the beta moves: the head of main's newest finished Real-app journeys run, the run the count reads (success or
 * failure, never cancelled; its merged report and a report from every shard, post-merge-trust.mjs). Main's own head
 * rarely has one, since a newer merge cancels its run, so the beta served builds no run had judged and testers tested
 * another build than the one counted. `runs` newest first, `reportsOf(id)` { jobs (null: unread), artifacts } (names);
 * { sha, run, why }, sha null when no run qualifies. `gate(sha)` is moneyGate for that head against the build served:
 * refused, the result keeps the run's head and run and adds `stay` (the beta stays where it is, #14660).
 */
export function provenHead(runs, reportsOf, gate = () => ({ ok: true })) {
  const done = runs.filter((r) => r.status === 'completed' && ['success', 'failure'].includes(r.conclusion)).slice(0, 5);
  for (const r of done) {
    const { jobs, artifacts } = reportsOf(r.id);
    if (!(jobs && artifacts.includes(JOURNEYS_ARTIFACT) && !shardsWithoutReport(jobs, artifacts).length)) continue;
    const found = { sha: r.head_sha, run: r.run_number, why: `the head of run ${r.run_number}, main's newest finished journeys run` };
    const money = gate(r.head_sha);
    if (money.ok) return found;
    return { ...found, stay: true, why: `main's newest finished journeys run, ${r.run_number}, is refused: ${money.why}` };
  }
  return { sha: null, why: `none of main's ${done.length} newest finished journeys runs holds every report, so the beta stays` };
}

/**
 * The money steps a move would lose (#14660): money steps that passed on the served build's run and did not pass on the
 * target's run (failed, skipped or not run). `money` is the set-aside's money guard (moneyGuardAt); a step it does not
 * know is money. A step missing from a run on main is one its leave-out plan dropped, and that plan drops only a step
 * that never passed on main (tooling/scripts/journey-leave-out.mjs), so a step the served build passed is always run.
 */
export function moneyLost(servedPassed, targetPassed, money) {
  const now = new Set(targetPassed);
  return [...new Set(servedPassed)]
    .filter((s) => (money[s] ?? true) && !now.has(s))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/**
 * Whether the beta may serve `sha` while it serves `served` (#14660): every money step that passed on the served build's
 * newest finished journeys run must pass on `sha`'s, so a move, a keep or a move back never adds a money red; a money
 * step that fails on both is no new red. The passes are each run's own entry in the verdict's stored pass history
 * (journey-verdict.mjs HISTORY_FILE; the target's file holds the served run's entry too when that run is in its history).
 * `runOf(sha)` gives the newest finished (success or failure) journeys run on main with that head, or null; `historyOf(run)`
 * its stored pass history, or null; both throw when GitHub is unread. Returns { ok, why, lost? }.
 *   - the same build: ok;
 *   - `sha` has no finished run, or its run no stored passes: refused (nothing judged its money steps);
 *   - the served build has no finished run at all (it came up before this check): ok, said so; only a build that passed
 *     this check is served after it;
 *   - the served run's passes are missing: refused.
 */
export function moneyGate({ sha, served, runOf, historyOf, money }) {
  const short = (s) => String(s).slice(0, 9);
  if (!served || sha === served) return { ok: true, why: `${short(sha)} is the build served` };
  const t = runOf(sha);
  if (!t) return { ok: false, why: `${short(sha)} has no finished journeys run on main, so nothing judged its money steps` };
  const th = historyOf(t);
  const passed = th?.runs?.[t.id]?.passed;
  if (!Array.isArray(passed)) return { ok: false, why: `run ${t.run_number} on ${short(sha)} stored no passes (${HISTORY_FILE})` };
  const s = runOf(served);
  if (!s) return { ok: true, why: `the build served, ${short(served)}, has no finished journeys run to compare its money steps with` };
  const before = th.runs[s.id]?.passed ?? historyOf(s)?.runs?.[s.id]?.passed;
  if (!Array.isArray(before))
    return { ok: false, why: `run ${s.run_number} on the build served, ${short(served)}, stored no passes (${HISTORY_FILE})` };
  const lost = moneyLost(before, passed, money);
  if (!lost.length) return { ok: true, why: `run ${t.run_number} passes every money step run ${s.run_number} on the build served passed` };
  const named = `${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}`;
  return {
    ok: false,
    lost,
    why: `${lost.length} money step${lost.length === 1 ? '' : 's'} that passed on run ${s.run_number} (the build served, ${short(served)}) did not pass on run ${t.run_number} (${short(sha)}): ${named}; the beta stays on ${short(served)}`,
  };
}

/** gh api, failing with gh's own words. */
function ghApi(...args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 });
  if (r.status !== 0)
    throw new Error(
      String(r.stderr || r.error?.message || '')
        .trim()
        .slice(0, 200),
    );
  return r.stdout;
}
const actionsAt = (p) => `repos/${REPORT_REPO}/actions/${p}`;

/** moneyGate read from GitHub with gh, with the money guard of the beta checkout; unread, refused with why. */
function moneyGateNow(sha, served, { checkout = betaPaths().checkout } = {}) {
  const runs = new Map();
  const runOf = (s) => {
    if (!runs.has(s)) {
      const list = JSON.parse(
        ghApi(actionsAt(`workflows/real-app-journeys.yml/runs?branch=main&status=completed&head_sha=${s}&per_page=20`)),
      ).workflow_runs;
      runs.set(s, list.find((r) => ['success', 'failure'].includes(r.conclusion)) ?? null);
    }
    return runs.get(s);
  };
  const historyOf = (run) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-passes-'));
    try {
      const r = spawnSync('gh', ['run', 'download', String(run.id), '--repo', REPORT_REPO, '--name', HISTORY_ARTIFACT, '--dir', dir], {
        encoding: 'utf8',
        timeout: 5 * 60_000,
      });
      if (r.status !== 0) {
        if (missingArtifact(r.stderr)) return null;
        throw new Error(
          String(r.stderr || r.error?.message || '')
            .trim()
            .slice(0, 200),
        );
      }
      const f = path.join(dir, HISTORY_FILE);
      return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    return moneyGate({ sha, served, runOf, historyOf, money: moneyGuardAt(checkout) });
  } catch (e) {
    return { ok: false, why: `the money steps of ${String(sha).slice(0, 9)} are unread (${e.message})` };
  }
}

/** provenHead read from GitHub with gh, gated against the build served (`served`); unread, { sha: null, why }. */
function provenNow(served = null, gate = moneyGateNow) {
  try {
    const runs = JSON.parse(
      ghApi(actionsAt('workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30')),
    ).workflow_runs;
    return provenHead(
      runs,
      (id) => ({
        jobs: runJobsSync(actionsAt(`runs/${id}/jobs?filter=latest`), (p) => JSON.parse(ghApi(p))),
        artifacts: ghApi('--paginate', '--jq', '.artifacts[].name', actionsAt(`runs/${id}/artifacts?per_page=100`))
          .split('\n')
          .filter(Boolean),
      }),
      (sha) => gate(sha, served),
    );
  } catch (e) {
    return { sha: null, why: `main's finished journeys runs are unread (${e.message}), so the beta stays` };
  }
}

/**
 * One line for `beta-host.mjs status`: the state, the commit served, main's commit when it differs, why, and where new
 * wallets are made (with invites refused while that is the TEST provider).
 */
export function statusLine(s) {
  const short = (sha) => String(sha ?? '').slice(0, 9);
  const parts = [`${s.state}: serves ${s.sha ? short(s.sha) : 'no commit yet'}`];
  if (s.mainAt && s.mainAt !== s.sha) parts.push(`main is at ${short(s.mainAt)}`);
  if (s.reason) parts.push(s.reason);
  if (s.why) parts.push(s.why);
  if (s.notice) parts.push(s.notice);
  if (s.walletProvider) {
    parts.push(`new wallets at ${PROVIDER_WORDS[s.walletProvider] ?? s.walletProvider}`);
    if (invitesRefused(s.walletProvider)) parts.push('invites refused');
  }
  return parts.join('; ');
}

/** Ask for a move on demand: the supervisor's next round (within 15 seconds) moves to main between slots. */
export function askMove(paths, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.moveNow, `${now.toISOString()}\n`);
}

/**
 * Ask for a move back (#11065): the supervisor's next round (within 15 seconds) moves the beta to `sha`, a commit on main,
 * and holds it there until main moves past the main of that moment. `bad` is the commit that broke testers.
 */
export function askBack(paths, { sha, bad }, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.backTo, `${JSON.stringify({ sha, bad, at: now.toISOString() })}\n`);
}

/** The longest a keep lasts from its ask: a tester's next-day visit is due 24 hours after its first (project-state
 *  tooling/beta/tester.mjs VISITS), and a stuck asker never freezes the beta longer. */
export const KEEP_MAX_H = 30;

/**
 * Ask the beta to move to `sha` and keep it until `until`. A tester's day spans a move otherwise: with nobody seen the
 * beta follows each merge, and with testers on it moves at the daily slot, so every tester that passed its first visit
 * ran its next-day visit on another build, and the build it started on was never the one served when its count and its
 * last step were read (5 of 5, 4 to 7 Dec).
 */
export function askKeep(paths, { sha, until, by = null }, now = new Date()) {
  fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.keep, `${JSON.stringify({ sha, until, by, at: now.toISOString() })}\n`);
}

/**
 * The keep a round honours: its time hasn't come, nor KEEP_MAX_H hours from the ask, and its commit is not the one that
 * failed to come up (`refused`). { sha, until, by } or null.
 */
function keptFor(keep, refused, now) {
  if (!keep?.sha || keep.sha === refused) return null;
  const until = Math.min(Date.parse(keep.until ?? ''), Date.parse(keep.at ?? '') + KEEP_MAX_H * 3_600_000);
  if (!Number.isFinite(until) || until <= now) return null;
  return { sha: keep.sha, until: new Date(until).toISOString(), by: keep.by ?? null };
}

/**
 * The hold a round keeps (#11065): a new ask sets it, with the main of this round; it lasts while main is still that
 * commit or the bad one, and a move on demand ends it. Returns the hold, or null, and a log line when it changed.
 */
function holdFor({ held = null, ask = null, asked = false, main, served }) {
  if (ask?.sha) {
    const bad = ask.bad ?? served ?? null;
    return {
      held: { sha: ask.sha, bad, mainAt: main, at: ask.at ?? null },
      line: `back: asked to ${ask.sha.slice(0, 9)}, held until main moves past ${main.slice(0, 9)}`,
    };
  }
  if (!held) return { held: null, line: null };
  if (asked) return { held: null, line: `back: the hold on ${held.sha.slice(0, 9)} ends on demand (beta-host.mjs move)` };
  if (main !== held.mainAt && main !== held.bad)
    return {
      held: null,
      line: `back: main moved past ${held.mainAt.slice(0, 9)} to ${main.slice(0, 9)}, so the hold on ${held.sha.slice(0, 9)} ends`,
    };
  return { held, line: null };
}

/**
 * The beta's stop: the TEST market maker's own stop, then the stack's, as `verify stop` runs them, without its gate.
 * `verify stop` stops only a stack that the latest `verify launch` started, and every round's launch after the first
 * finds the stack running, so it left every process up, team-tls included. The beta owns its whole stack.
 */
export function stopCommands(paths) {
  const scripts = path.join(paths.checkout, 'tooling', 'scripts');
  return [
    [path.join(scripts, 'local-test-market.mjs'), 'stop'],
    [path.join(scripts, 'local-test-stack.mjs'), 'stop'],
  ];
}

/** Run stopCommands in the beta checkout on its slot; resolves to the first failing exit code, else 0. */
async function stopStack(paths, runWith = run, reapWith = stopLeftoverAnvils) {
  let code = 0;
  for (const args of stopCommands(paths)) {
    const c = await runWith(paths, 'node', args, { cwd: paths.checkout, env: stackEnv(paths) });
    if (c !== 0 && code === 0) code = c;
  }
  const reaped = reapWith(paths);
  if (reaped?.line) log(paths, reaped.line);
  return code;
}

/** The repository the beta checkout is a worktree of: the one holding this script's own checkout. */
function mainRepo() {
  const r = spawnSync('git', ['-C', HERE, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('beta: this script is not inside a git checkout');
  return path.dirname(r.stdout.trim());
}

/** The beta's own checkout, a detached worktree of origin/main, made when missing; null when it is there, else why not. */
function ensureCheckout(paths) {
  if (fs.existsSync(path.join(paths.checkout, '.git'))) return null;
  const repo = mainRepo();
  git(repo, 'fetch', '--quiet', 'origin', 'main');
  const add = git(repo, 'worktree', 'add', '--detach', paths.checkout, 'origin/main');
  return add.status === 0 ? null : `could not make the checkout: ${add.stderr.trim()}`;
}

/** What a round reaches outside itself: git, commands, the TEST funds check, the readied probe, the clock. A test replaces them. */
const roundIo = {
  git,
  run,
  check: (state, link) => checkStack(state, link, BETA_ROUND_HOSTS, BETA_CUSTODY),
  readied: readiedNow,
  proven: provenNow,
  gate: (sha, served) => moneyGateNow(sha, served),
  anvil: ensureAnvil,
  reapAnvil: stopLeftoverAnvils,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  /** The month's paid-signature ceiling the round starts the stack under; its provider follows (walletProviderFor). */
  paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
  /** Whether the checkout now holds another supervisor than the one running (its settings may differ from this copy's). */
  newer: (paths) => SELF.startsWith(paths.checkout + path.sep) && selfHash() !== LOADED,
};

export async function round(paths = betaPaths(), io = {}) {
  const {
    git,
    run,
    check: checkWith,
    readied: readiedWith,
    proven: provenWith,
    gate: gateWith,
    anvil,
    reapAnvil,
    sleep,
    now,
    newer,
    paidCeiling,
  } = {
    ...roundIo,
    ...io,
  };
  const provider = walletProviderFor(paidCeiling);
  const finish = (p, status) => finishRound(p, status, provider);
  fs.mkdirSync(paths.state, { recursive: true, mode: 0o700 });
  const noCheckout = ensureCheckout(paths);
  if (noCheckout) return finish(paths, { state: 'down', reason: noCheckout });
  const fetched = git(paths.checkout, 'fetch', '--quiet', 'origin', 'main');
  if (fetched.status !== 0) log(paths, `fetch failed (${fetched.stderr.trim()}); the round goes on with the last main it has`);
  const mainAt = git(paths.checkout, 'rev-parse', 'origin/main').stdout.trim();
  const head = git(paths.checkout, 'rev-parse', 'HEAD').stdout.trim();
  // Unread, the beta stays where it is, and a hold or a refusal stands as it was. A judged head that would lose a money
  // step the build served passes (`stay`, moneyGate) is read, so holds still end, but the beta stays where it is (#14660).
  const proven = provenWith(head);
  const judged = proven.sha ?? head;
  const mainTarget = proven.stay ? head : judged;
  const prev = readJson(paths.status, {});
  const screening = fs.existsSync(paths.screening);
  // The last commit that came up, and the moved commit that failed: refused only until main moves past it (#11029).
  const served = readJson(paths.served, {}) ?? {};
  let good = served.good ?? (prev.state === 'up' ? prev.sha : null) ?? null;
  let refused = served.refused?.sha === judged || !proven.sha ? (served.refused ?? null) : null;
  // A move this supervisor's previous copy handed over to it (below): its launch fails back like any move.
  const resumed = served.handover === head;
  let handover = null;
  const asked = fs.existsSync(paths.moveNow);
  // A move back (`beta-host.mjs back`, #11065): the beta goes to the named commit and stays there until main moves past
  // the main of the ask; the round's target is then the held commit, never main.
  const backAsk = readJson(paths.backTo, null);
  const hold = proven.sha
    ? holdFor({ held: served.held ?? null, ask: backAsk, asked, main: judged, served: prev.sha ?? head })
    : { held: served.held ?? null, line: null };
  if (hold.line) log(paths, hold.line);
  let held = hold.held;
  // A keep (askKeep): the beta moves to the asked commit and stays there while a tester's day runs on it; a move on
  // demand or a move back ends it.
  const keepAsk = readJson(paths.keep, null);
  let kept = asked || held ? null : keptFor(keepAsk, served.refused?.sha ?? null, now());
  // A move back or a keep is a move like any other (#14660): one that would lose a money step the build served passes
  // is refused, its ask ends, and the beta stays where it is.
  const askedTo = held?.sha ?? kept?.sha ?? null;
  const askMoney = askedTo && askedTo !== head ? gateWith(askedTo, head) : null;
  const stayWhy = askMoney && !askMoney.ok ? `${held ? 'back' : 'keep'} to ${askedTo.slice(0, 9)} is refused: ${askMoney.why}` : null;
  if (stayWhy) {
    log(paths, stayWhy);
    held = null;
    kept = null;
  }
  if (keepAsk && !kept) fs.rmSync(paths.keep, { force: true });
  const target = stayWhy ? head : held ? held.sha : kept ? kept.sha : mainTarget;
  const keptWhy = kept
    ? `kept on ${kept.sha.slice(0, 9)} until ${kept.until.slice(0, 16).replace('T', ' ')} UTC${kept.by ? ` for ${kept.by}` : ''} (beta-host.mjs move ends it)`
    : null;
  const heldWhy = held
    ? `held on ${held.sha.slice(0, 9)} (beta-host.mjs back)${held.bad ? `: ${held.bad.slice(0, 9)} broke testers` : ''}; main waits until it moves past ${held.mainAt.slice(0, 9)} (beta-host.mjs move ends the hold now)`
    : null;
  const due = moveDue({
    testers: testersOn(paths, now()),
    invited: readInvited(paths.invited).size,
    now: now(),
    updatedAt: prev.updatedAt,
    at: process.env.BETA_MOVE_AT ?? BETA_MOVE_AT,
    asked,
  });
  const slot = held ? { due: true, why: heldWhy } : kept ? { due: head !== kept.sha, why: keptWhy } : due;
  const step = decide({ screening, head, target, due: slot.due, refused: held ? null : refused?.sha });
  log(paths, `round: ${step} (checkout ${head.slice(0, 9)}, main ${target.slice(0, 9)})`);
  if (step === 'blocked')
    return finish(paths, {
      state: 'blocked',
      reason: `no TEST screening file at ${paths.screening}: Edge would refuse every call, so nothing is built (docs/runbooks/beta-link.md)`,
      sha: head,
    });
  if (asked) fs.rmSync(paths.moveNow, { force: true });
  if (backAsk && proven.sha) fs.rmSync(paths.backTo, { force: true });
  let why = stayWhy
    ? stayWhy
    : held
      ? heldWhy
      : kept
        ? keptWhy
        : step === 'update'
          ? `moved to main ${target.slice(0, 9)} ${slot.why}, ${proven.why}`
          : head === target
            ? proven.stay
              ? proven.why
              : `serves ${proven.sha ? proven.why : `its commit: ${proven.why}`}`
            : refused
              ? `main ${target.slice(0, 9)} is refused (${refused.reason}); the beta stays on ${head.slice(0, 9)} until main moves past it`
              : slot.why;
  const record = () =>
    fs.writeFileSync(
      paths.served,
      `${JSON.stringify({ good, refused, ...(held ? { held } : {}), ...(handover ? { handover } : {}) }, null, 2)}\n`,
    );
  const end = (status) => {
    if (status.state === 'up') good = status.sha;
    record();
    return finish(paths, { ...status, why, ...(refused ? { refused } : {}), ...(held ? { held } : {}), ...(kept ? { kept } : {}) });
  };
  const chain = anvil(paths);
  log(paths, chain.line);
  const settingsNew = settingsChanged(paths, paidCeiling);
  const otherCustody = bookOnOtherCustody(paths);
  const env = stackEnv(paths, process.env, fs.existsSync(paths.anvil), paidCeiling);
  // A tester never meets the stack half-built (#10299): from before the checkout moves until the stack is readied, the
  // status reads `updating`, and the front shows its updating page instead of the app. A launch on a stack that was up and
  // readied restarts nothing (same commit), so it stays `up`.
  const before =
    !chain.fresh && !settingsNew && !otherCustody && step === 'launch' && prev.state === 'up' ? await readiedWith(BETA_LINK) : null;
  const warm = Boolean(before && (before.ok || before.answered));
  const updating = (reason, from, to) =>
    writeStatus(
      paths,
      {
        state: 'updating',
        reason,
        sha: from,
        target: to,
        since: new Date(now()).toISOString(),
        updatedAt: prev.updatedAt,
        mainAt,
      },
      provider,
    );
  if (!warm)
    updating(
      step !== 'update' ? 'starting what is down' : held ? `going back to ${target.slice(0, 9)}` : `moving to main ${target.slice(0, 9)}`,
      head,
      step === 'update' ? target : head,
    );

  /**
   * Bring the stack up on `sha`: check it out when `move`, install, launch, the TEST funds check, readied. Returns the
   * status it ends in, unwritten: the round decides whether a failed move goes back first.
   */
  const bring = async (sha, { move, updatedAt }) => {
    const base = { sha, updatedAt, mainAt };
    if (move) {
      const co = git(paths.checkout, 'checkout', '--quiet', '--detach', sha);
      // Only a go-back moves here, so the checkout is still on the moved commit.
      if (co.status !== 0)
        return { state: 'down', reason: `checkout of ${sha} failed: ${co.stderr.trim()}`, sha: target, updatedAt, mainAt };
      if ((await run(paths, 'pnpm', ['install', '--frozen-lockfile'], { cwd: paths.checkout, env })) !== 0)
        return { state: 'down', reason: 'pnpm install failed (round.log)', ...base };
    }
    const reaped = reapAnvil(paths);
    if (reaped?.line) log(paths, reaped.line);
    const stackCli = path.join(paths.checkout, 'tooling', 'scripts', 'local-test-stack.mjs');
    const launched = await run(paths, 'node', [stackCli, 'start', 'verify', 'launch'], { cwd: paths.checkout, env });
    if (launched === 0) fs.writeFileSync(paths.settings, `${settingsLine(paths, paidCeiling)}\n`);
    const check = await checkWith(paths.state, BETA_LINK);
    for (const l of check.lines) log(paths, `check: ${l}`);
    if (!check.ok) {
      await stopStack(paths, run, reapAnvil);
      return { state: 'refused', reason: 'the TEST funds check failed, so the stack was stopped', check: check.lines, ...base };
    }
    if (launched !== 0) return { state: 'down', reason: `verify launch exited ${launched} (round.log)`, check: check.lines, ...base };
    // Readied: still `updating` until Markets lists priced markets, so Home and Markets open full.
    let ready = await readiedWith(BETA_LINK);
    for (const until = now() + READY_WAIT_MS; !ready.ok && now() < until;) {
      await sleep(READY_EVERY_MS);
      ready = await readiedWith(BETA_LINK);
    }
    log(paths, `readied: ${ready.ok ? 'ok' : 'not yet'}: ${ready.why}`);
    // The stack serves and only the venue's prices are missing (#12396): up, with the notice in status.json, and the
    // desk shows its own refusal for the venue's prices; never the closed page for everything else.
    if (!ready.ok && ready.answered)
      return {
        state: 'up',
        ...base,
        upSince: warm && prev.upSince ? prev.upSince : new Date(now()).toISOString(),
        notice: `the venue's prices are missing (${ready.why}); the desk shows its own notice and everything else serves`,
        check: check.lines,
      };
    if (!ready.ok)
      return {
        state: 'down',
        reason: `not readied ${READY_WAIT_MS / 60_000} minutes after the launch: ${ready.why}`,
        check: check.lines,
        ...base,
      };
    return { state: 'up', ...base, upSince: warm && prev.upSince ? prev.upSince : new Date(now()).toISOString(), check: check.lines };
  };

  if (chain.fresh) log(paths, 'anvil: new or changed, so the stack is stopped and started whole on its TEST chain');
  else if (settingsNew || otherCustody)
    log(paths, `settings: ${settingsLine(paths, paidCeiling)} are new, so the stack is stopped and started whole on them`);
  const whole = chain.fresh || settingsNew || Boolean(otherCustody);
  if (step === 'update') {
    // Stop before the move only when the stack must start whole; otherwise the launch after the move restarts what moved.
    const co = git(paths.checkout, 'checkout', '--quiet', '--detach', target);
    if (co.status !== 0) {
      // A checkout that fails is the box's fault (a damaged object after an unclean restart, #12396), not main's: main is
      // not refused, and the commit that works is launched now, so the beta stays up; the next round tries main again.
      const back = good ?? head;
      const failed = `checkout of main ${target.slice(0, 9)} failed: ${co.stderr.trim()}`;
      log(paths, `${failed}; launching ${back.slice(0, 9)}, the commit that works`);
      why = `${failed}; the beta stays on ${back.slice(0, 9)} and the next round tries main again`;
      return end(await bring(back, { move: back !== head, updatedAt: prev.updatedAt }));
    }
    const updatedAt = new Date(now()).toISOString();
    if ((await run(paths, 'pnpm', ['install', '--frozen-lockfile'], { cwd: paths.checkout, env })) !== 0) {
      const failed = { state: 'down', reason: 'pnpm install failed (round.log)', sha: target, updatedAt, mainAt };
      return end(await goBack(failed, updatedAt));
    }
    // The moved checkout holds another copy of this supervisor: its stack settings and checks are the ones this commit
    // needs, never this copy's. Launched with this copy's, a commit that needs a new setting fails and goes back, and the
    // checkout never holds the new copy long enough to start it (#11075: every main after a new required setting was
    // refused for an hour). So the new copy launches it: this round ends behind the updating page, and serve starts the
    // new copy at once.
    if (newer(paths)) {
      handover = target;
      record();
      log(paths, `serve: main ${target.slice(0, 9)} changes beta-host.mjs; the new copy launches it with its own settings`);
      return { state: 'updating', sha: target, handover: true };
    }
    if (whole) await stopStack(paths, run, reapAnvil);
    if (otherCustody) log(paths, moveBookAside(paths, otherCustody, new Date(now())));
    return end(await goBack(await bring(target, { move: false, updatedAt }), updatedAt));
  }
  if (whole) await stopStack(paths, run, reapAnvil);
  if (otherCustody) log(paths, moveBookAside(paths, otherCustody, new Date(now())));
  if (resumed && head === target) {
    // The move the previous copy handed over: a launch that fails goes back to the last good commit, as a move does. Only
    // while it is still the target: goBack refuses `target`, and a newer main nobody tried must never be refused.
    const updatedAt = new Date(now()).toISOString();
    return end(await goBack(await bring(head, { move: false, updatedAt }), updatedAt));
  }
  return end(await bring(head, { move: false, updatedAt: prev.updatedAt }));

  /**
   * A moved commit that did not come up: the testers go back to the last good commit, behind the updating page, and the
   * moved commit is refused until main moves past it (#11029). With no good commit known, or the good commit itself, the
   * failure stands and the next due round tries again.
   */
  async function goBack(failed, updatedAt) {
    // A held commit that fails stands as it is: going back would serve the commit that broke testers.
    if (failed.state === 'up' || held || !good || good === target) return failed;
    // The check's findings name keys and hosts, never a value (fundsCheck): the refusal's issue quotes them (beta-refused.mjs).
    const findings = (failed.check ?? []).filter((l) => l.startsWith('FAIL'));
    refused = { sha: target, reason: failed.reason, at: new Date(now()).toISOString(), ...(findings.length ? { findings } : {}) };
    record();
    log(paths, `back: main ${target.slice(0, 9)} did not come up (${failed.reason}); back to the last good commit ${good.slice(0, 9)}`);
    updating(`main ${target.slice(0, 9)} failed its check; going back to ${good.slice(0, 9)}`, target, good);
    // The failed build is stopped whole, with its own stop scripts, before the checkout moves back.
    await stopStack(paths, run, reapAnvil);
    const back = await bring(good, { move: true, updatedAt });
    why =
      back.state === 'up'
        ? `back on the last good commit ${good.slice(0, 9)}: main ${target.slice(0, 9)} failed its check (${failed.reason}) and is refused until main moves past it`
        : `main ${target.slice(0, 9)} failed its check (${failed.reason}), and going back to ${good.slice(0, 9)} failed too`;
    return back;
  }
}

function finishRound(paths, status, provider) {
  writeStatus(paths, status, provider);
  log(paths, `round: ${status.state}${status.reason ? `: ${status.reason}` : ''}`);
  return status;
}

const fileHash = (file) => {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
};
/** This copy's hash as loaded: a checkout moved to a main that changes it holds a newer supervisor than the one running. */
const LOADED = selfHash();

/** A stack log over this size is rotated (rotateLogs): the edge's grew past 1 GB on the beta before it was (#12397). */
const LOG_ROTATE_BYTES = 100 * 1024 * 1024;

/**
 * Each log in the stack's log folder over `maxBytes` is copied to `<name>.1` (replacing the older copy) and emptied in
 * place. The services hold their logs open to append (local-test-stack.mjs startProc), so emptying in place, not moving,
 * keeps them writing to it; a line written between the copy and the emptying is lost. Returns the names rotated.
 */
export function rotateLogs(dir, { maxBytes = LOG_ROTATE_BYTES } = {}) {
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.log'));
  } catch {
    return [];
  }
  const rotated = [];
  for (const name of names) {
    const file = path.join(dir, name);
    if (fs.statSync(file).size <= maxBytes) continue;
    fs.copyFileSync(file, `${file}.1`);
    fs.truncateSync(file, 0);
    rotated.push(name);
  }
  return rotated;
}

/** How often the invited testers' pass runs (beta-invited.mjs): a Full request is approved and funded within a minute. */
const INVITED_EVERY_MS = 15_000;

/**
 * Whether the invited pass runs now: the stack is up, someone invited has opened the mailbox, and no pass is running.
 * Idle (no invited viewer yet) it starts nothing.
 */
export const invitedPassDue = ({ state, invited, running }) => state === 'up' && invited > 0 && !running;

/**
 * One invited pass at a time, from the checkout's own copy, its lines in the round log; never longer than 2 minutes. A
 * failed pass waits a minute before the next, so a stack that refuses fills the log once a minute, not every 15 s.
 */
export function invitedLoop(paths, { script = path.join(paths.checkout, 'tooling', 'beta', 'beta-invited.mjs') } = {}) {
  return passLoop(paths, { script, args: ['pass', '--root', paths.root, '--checkout', paths.checkout], every: INVITED_EVERY_MS });
}

/** How often the testers' reports pass runs (beta-reports.mjs): a STUCK tester or a help request is an issue within 5 min. */
const REPORTS_EVERY_MS = 5 * 60_000;

/** The reports pass (#11218), on the same terms as the invited pass: each STUCK tester and help request is an issue. */
function reportsLoop(paths, { script = path.join(paths.checkout, 'tooling', 'beta', 'beta-reports.mjs') } = {}) {
  return passLoop(paths, { script, args: ['pass', '--root', paths.root], every: REPORTS_EVERY_MS });
}

function passLoop(paths, { script, args, every }) {
  let running = false;
  let nextAt = 0;
  const tick = () => {
    if (Date.now() < nextAt) return;
    if (!invitedPassDue({ state: readJson(paths.status, {})?.state, invited: readInvited(paths.invited).size, running })) return;
    running = true;
    const out = fs.openSync(paths.log, 'a');
    const child = spawn('node', [script, ...args], { cwd: paths.checkout, env: stackEnv(paths), stdio: ['ignore', out, out] });
    const timer = setTimeout(() => child.kill('SIGTERM'), 120_000);
    let ended = false;
    const end = (code) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      fs.closeSync(out);
      if (code !== 0) nextAt = Date.now() + 60_000;
      running = false;
    };
    child.on('close', (code) => end(code ?? 1));
    child.on('error', () => end(127));
  };
  const timer = setInterval(tick, every);
  return () => clearInterval(timer);
}

/** How soon a round that ended `down` tries again (#12396): about a minute, not the full BETA_EVERY_MIN. */
export const DOWN_RETRY_MS = 60_000;

/** How long serve waits after a round that ended in `status`: a minute after `down`, else `everyMin` minutes. */
export const nextRoundIn = (status, everyMin) => (status?.state === 'down' ? DOWN_RETRY_MS : everyMin * 60_000);

/** How often serve reads whether the beta has been out of `up` too long (beta-down.mjs), rounds included. */
const DOWN_PASS_EVERY_MS = 60_000;

/** The beta's own down issue (beta-down.mjs): status.json and down-issue.json in its folder, gh as the box is signed in. */
export function downTick(paths, { deps = ghDeps(), now = Date.now() } = {}) {
  return downPass({ status: readJson(paths.status, null), file: downIssuePath(paths.root), deps, now });
}

export { DOWN_ISSUE_AFTER_MS } from './beta-down.mjs';

function downLoop(paths) {
  const tick = () => {
    try {
      for (const line of downTick(paths)) log(paths, line);
    } catch (err) {
      log(paths, `down issue: ${err.message}`);
    }
  };
  tick();
  const timer = setInterval(tick, DOWN_PASS_EVERY_MS);
  return () => clearInterval(timer);
}

/**
 * The nightly backup (beta-backup.mjs, #12400), in its own process so the mailbox this process serves never waits on it:
 * at the first round after BETA_BACKUP_AT (UTC; the service's environment may set another), and again two hours after a
 * failed one. Its line goes to round.log and its record to backup.json, which status reads with the limits.
 */
async function backupIfDue(paths, now = Date.now()) {
  const record = readJson(backupPaths(paths.root).record, null);
  if (!backupDue({ record, now, at: process.env.BETA_BACKUP_AT ?? BETA_BACKUP_AT })) return;
  const code = await run(paths, 'node', [path.join(paths.checkout, 'tooling', 'beta', 'beta-backup.mjs'), 'run', '--root', paths.root], {
    cwd: paths.checkout,
    env: process.env,
  });
  if (code !== 0) log(paths, `backup: exited ${code}; see the line above and backup.json`);
}

/** How often the wait between rounds looks for an ask. */
const ASK_POLL_MS = 15_000;

/**
 * An ask the wait between rounds starts the next round for: a move (`beta-host.mjs move`), a move back (`back`), or a
 * keep (`keep`) written since the last round started (#14577); a keep the last round already read stays until its time
 * and must not wake every poll.
 */
function askWaiting(paths, since) {
  if (fs.existsSync(paths.moveNow) || fs.existsSync(paths.backTo)) return true;
  try {
    // A file's time comes from the kernel's coarse clock, a few ms behind Date.now(): a second's slack, at worst one
    // extra round that finds nothing to do.
    return fs.statSync(paths.keep).mtimeMs >= since - 1000;
  } catch {
    return false;
  }
}

/** The wait between rounds: `ms`, or until an ask (askWaiting), looked for every ASK_POLL_MS, so it starts within 15 seconds. */
export async function waitForRound(paths, { ms, since, clock = Date.now, sleep = (t) => new Promise((r) => setTimeout(r, t)) }) {
  for (const until = clock() + ms; clock() < until && !askWaiting(paths, since);) await sleep(ASK_POLL_MS);
}

async function serve(paths) {
  const everyMin = Number(process.env.BETA_EVERY_MIN ?? 30);
  if (!Number.isFinite(everyMin) || everyMin < 5 || everyMin > 55) throw new Error('BETA_EVERY_MIN must be 5 to 55');
  const mine = selfHash();
  serveMailbox(paths);
  invitedLoop(paths);
  reportsLoop(paths);
  downLoop(paths);
  for (;;) {
    const roundStart = Date.now();
    try {
      await round(paths);
    } catch (err) {
      finishRound(paths, { state: 'down', reason: `round threw: ${err.message}` });
    }
    try {
      for (const line of refusedPass({ status: readJson(paths.status, {}), file: refusedIssuePath(paths.root), deps: ghDeps() }))
        log(paths, line);
    } catch (err) {
      log(paths, `refused issue: ${err.message}`);
    }
    try {
      await backupIfDue(paths);
    } catch (err) {
      log(paths, `backup: ${err.message}`);
    }
    try {
      await recordLimits(paths);
    } catch (err) {
      log(paths, `limits: ${err.message}`);
    }
    try {
      for (const name of rotateLogs(path.join(paths.state, 'logs'))) log(paths, `logs: ${name} rotated to ${name}.1`);
    } catch (err) {
      log(paths, `logs: ${err.message}`);
    }
    try {
      syncFront(paths);
    } catch (err) {
      log(paths, `front: ${err.message}`);
    }
    try {
      syncPriority(paths);
    } catch (err) {
      log(paths, `priority: ${err.message}`);
    }
    // The checkout's copy of this file moved with main: start the new one at once (selfRestart), else exit and let
    // systemd (Restart=always) start it.
    if (SELF.startsWith(paths.checkout + path.sep) && selfHash() !== mine) {
      if (selfRestart() === 'restart') {
        log(paths, 'serve: beta-host.mjs or launch-custody.mjs changed on main; systemd starts the new copy now');
        // systemd stops this copy as its restart job runs; should it not, exit and Restart=always starts the new one.
        await new Promise((r) => setTimeout(r, 30_000));
      } else log(paths, 'serve: beta-host.mjs or launch-custody.mjs changed on main; exiting so the new copy starts');
      process.exit(0);
    }
    await waitForRound(paths, { ms: nextRoundIn(readJson(paths.status, null), everyMin), since: roundStart });
  }
}

const BETA_SERVICE = 'intafaced-beta.service';

/**
 * How the supervisor hands over to a new copy of itself (#10888): when it is its unit's main process, it asks systemd to
 * restart the unit now ('restart'), so the TEST mailbox is down only while node starts, not for RestartSec; run by
 * hand, or when systemd refuses, it exits ('exit').
 */
export function selfRestart({
  pid = process.pid,
  systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', timeout: 10_000 }),
} = {}) {
  const show = systemctl('show', BETA_SERVICE, '-p', 'MainPID');
  if (show.status !== 0 || Number(/MainPID=(\d+)/.exec(show.stdout ?? '')?.[1]) !== pid) return 'exit';
  return systemctl('restart', '--no-block', BETA_SERVICE).status === 0 ? 'restart' : 'exit';
}

/**
 * The beta runs ahead of builders on the shared box (#11062). Every unit of the beta (supervisor and stack, front,
 * tunnel) sits in the user manager's app.slice beside T3's agents (app-t3code.slice, weight 10) and other user services
 * (systemd's default 100): 1000 gives testers' desks the CPU and disk first when a builder runs a full suite. No Nice
 * or CPUSchedulingPolicy: a user manager may refuse those at exec time, and the beta would not start.
 */
export const BETA_PRIORITY = Object.freeze({ CPUWeight: '1000', IOWeight: '1000' });
const PRIORITY_LINES = Object.entries(BETA_PRIORITY)
  .map(([k, v]) => `${k}=${v}\n`)
  .join('');
/**
 * The memory the beta's stack (2.4 GB on 27 Nov) keeps when the box reclaims: builders' memory goes first. It holds
 * within the protection the box grants its user slice (a root setting outside this repo), shared with T3's own.
 */
const BETA_MEMORY_LOW = '2G';
/**
 * The beta's OOM score adjustment (#12444): the supervisor and every stack process it spawns inherit -500, so under
 * memory pressure earlyoom and the kernel kill builders' processes before svc-trade and the rest of the beta stack.
 * Systemd clamps a user unit's OOMScoreAdjust to the user manager's floor (-900 on the beta box) rather than refusing
 * exec, so a host without a lowered user manager still starts the service.
 */
const BETA_OOM_SCORE_ADJUST = '-500';

/** The drop-in that gives the hand-installed tunnel unit the beta's weights. */
export function tunnelDropInText() {
  return `# Written by intafaced tooling/beta/beta-host.mjs (#11062): the beta's public door runs ahead of builders.
[Service]
${PRIORITY_LINES}`;
}

/** The systemd user service that keeps `serve` running. KillMode=process: a restart of the supervisor leaves the stack up. */
export function unitText(paths) {
  return `[Unit]
Description=INTAFACED beta link: the Customer app on main, TEST funds only (intafaced tooling/beta/beta-host.mjs, #9346)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${paths.checkout}
ExecStart=/bin/bash -lc 'exec node tooling/beta/beta-host.mjs serve'
Restart=always
RestartSec=60
KillMode=process
${PRIORITY_LINES}MemoryLow=${BETA_MEMORY_LOW}
OOMScoreAdjust=${BETA_OOM_SCORE_ADJUST}

[Install]
WantedBy=default.target
`;
}

const FRONT_SERVICE = 'intafaced-beta-front.service';

/**
 * The public front's systemd user service (beta-front.mjs), run from the beta checkout, so a merged change to the front
 * reaches the link with the round that moves the checkout (#10294), not by a copy placed by hand.
 */
export function frontUnitText(paths) {
  return `[Unit]
Description=INTAFACED beta public front: 127.0.0.1:6211 -> app :6210, 127.0.0.1:6291 -> TEST mailbox :6290, 127.0.0.1:6221 -> join :6220, for https://beta.intafaced.com and https://join.intafaced.com (cloudflared)
After=intafaced-beta.service

[Service]
Type=simple
WorkingDirectory=${paths.checkout}
ExecStart=/bin/bash -lc 'exec node tooling/beta/beta-front.mjs'
Restart=always
RestartSec=5
${PRIORITY_LINES}
[Install]
WantedBy=default.target
`;
}

/**
 * What the supervisor does to the front after a round: 'none' where no front is installed (it is installed with the
 * tunnel, docs/runbooks/beta-link.md), 'install' when its unit is not the one above (write it, reload, restart),
 * 'restart' when the checkout's beta-front.mjs is not the file it last started on, else 'keep'.
 */
export function frontAction({ unitOnDisk, unitWanted, startedOn, fileHash: now }) {
  if (unitOnDisk == null || now == null) return 'none';
  if (unitOnDisk !== unitWanted) return 'install';
  return startedOn === now ? 'keep' : 'restart';
}

export function syncFront(paths, systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' })) {
  let unitOnDisk = null;
  try {
    unitOnDisk = fs.readFileSync(paths.frontUnit, 'utf8');
  } catch {}
  const unitWanted = frontUnitText(paths);
  const hash = fileHash(path.join(paths.checkout, 'tooling', 'beta', 'beta-front.mjs'));
  const action = frontAction({ unitOnDisk, unitWanted, startedOn: readJson(paths.front, {})?.sha256 ?? null, fileHash: hash });
  if (action === 'none' || action === 'keep') return action;
  if (action === 'install') {
    fs.writeFileSync(paths.frontUnit, unitWanted);
    systemctl('daemon-reload');
  }
  const r = systemctl('restart', FRONT_SERVICE);
  if (r.status === 0) fs.writeFileSync(paths.front, `${JSON.stringify({ sha256: hash, at: new Date().toISOString() })}\n`);
  log(paths, `front: ${action}${r.status === 0 ? '' : ` failed (systemctl exited ${r.status})`}`);
  return action;
}

/**
 * Keeps the beta's own unit and the tunnel's drop-in as this checkout writes them, so a box installed earlier takes the
 * weights with the next move to main. A reload applies them to the running units; nothing restarts. Only what is
 * installed is touched: no beta unit, no tunnel unit, nothing written. Returns the files it wrote.
 */
export function syncPriority(paths, systemctl = (...args) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' })) {
  const read = (file) => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  };
  const wanted = [];
  if (read(paths.unit) != null) wanted.push([paths.unit, unitText(paths)]);
  if (read(paths.tunnelUnit) != null) wanted.push([paths.tunnelDropIn, tunnelDropInText()]);
  const written = [];
  for (const [file, text] of wanted) {
    if (read(file) === text) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    written.push(file);
  }
  if (written.length) {
    const r = systemctl('daemon-reload');
    log(paths, `priority: wrote ${written.join(', ')}${r.status === 0 ? '' : `; daemon-reload exited ${r.status}`}`);
  }
  return written;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const paths = betaPaths();
  if (cmd === 'serve') return serve(paths);
  if (cmd === 'round') {
    const s = await round(paths);
    process.exit(s.state === 'up' || s.state === 'blocked' ? 0 : 1);
  }
  if (cmd === 'check') {
    const i = rest.indexOf('--state');
    const state = i >= 0 ? path.resolve(rest[i + 1]) : paths.state;
    const marker = readJson(path.join(state, 'LOCAL-TEST-STACK.json'), {});
    const link = state === paths.state || !marker.ports?.customer ? BETA_LINK : `http://127.0.0.1:${marker.ports.customer}/`;
    const h = rest.indexOf('--hosted');
    const allow = h >= 0 ? hostedAllowList(rest[h + 1]) : state === paths.state ? BETA_ROUND_HOSTS : NO_HOSTS;
    // The beta's own stack runs custody as launch does (BETA_CUSTODY); another stack's switch is its own.
    const c = await checkStack(state, link, allow, state === paths.state ? BETA_CUSTODY : null);
    for (const l of c.lines) console.log(l);
    process.exit(c.ok ? 0 : 1);
  }
  if (cmd === 'status') {
    const s = readJson(paths.status);
    // Each outside limit, read now rather than at the last round (#11063).
    const limits = await readLimits(limitPaths(paths), {
      spotFree: liveDeps().spotFree,
      walletProvider: BETA_WALLET_PROVIDER,
      paidCeiling: BETA_PAID_SIGNATURES_PER_MONTH,
    });
    console.log(`${limitsLine(limits)}\n${limitsReport(limits)}`);
    console.log(s ? `${statusLine(s)}\n${JSON.stringify(s, null, 2)}` : `no round yet (${paths.status})`);
    return;
  }
  if (cmd === 'testers') {
    // Where each invited tester is, from the beta stack's own records (beta-testers.mjs), as this stack's env names it.
    const r = spawnSync(process.execPath, [path.join(HERE, 'beta-testers.mjs'), '--root', paths.root, ...rest], {
      env: stackEnv(paths),
      stdio: 'inherit',
    });
    process.exit(r.status ?? 1);
  }
  if (cmd === 'move') {
    askMove(paths);
    console.log(`asked: the supervisor moves the beta to main within 15 seconds (${paths.moveNow}); status: beta-host.mjs status`);
    return;
  }
  if (cmd === 'keep') {
    const s = readJson(paths.status, {}) ?? {};
    const [want, when, by] = rest;
    if (!want || !when) throw new Error('keep <sha> <until> [<by>]: name a commit on main and an ISO time (or now)');
    if (want.startsWith('-')) throw new Error(`${want} is not a commit: name a commit, not an option`);
    const r = git(paths.checkout, 'rev-parse', '--verify', '--quiet', `${want}^{commit}`);
    const sha = r.stdout.trim();
    if (r.status !== 0 || !sha) throw new Error(`${want} is not a commit in the beta checkout (${paths.checkout})`);
    if (sha !== s.sha && git(paths.checkout, 'merge-base', '--is-ancestor', sha, 'origin/main').status !== 0)
      throw new Error(`${sha.slice(0, 9)} is not on main: the beta keeps only a commit main has had`);
    const until = when === 'now' ? new Date().toISOString() : when;
    if (!Number.isFinite(Date.parse(until))) throw new Error(`${until} is not a time`);
    askKeep(paths, { sha, until, by: by ?? null });
    console.log(
      `asked: the beta keeps ${sha.slice(0, 9)} until ${until} (at most ${KEEP_MAX_H} h; ${paths.keep}); status: beta-host.mjs status`,
    );
    return;
  }
  if (cmd === 'back') {
    const s = readJson(paths.status, {}) ?? {};
    const current = s.sha ?? git(paths.checkout, 'rev-parse', 'HEAD').stdout.trim();
    if (!current) throw new Error(`no commit served yet (${paths.status})`);
    const want = rest[0] ?? `${current}^`;
    if (want.startsWith('-')) throw new Error(`${want} is not a commit: name a commit, not an option`);
    const r = git(paths.checkout, 'rev-parse', '--verify', '--quiet', `${want}^{commit}`);
    const sha = r.stdout.trim();
    if (r.status !== 0 || !sha) throw new Error(`${want} is not a commit in the beta checkout (${paths.checkout})`);
    if (sha === current) throw new Error(`the beta already serves ${sha.slice(0, 9)}`);
    if (git(paths.checkout, 'merge-base', '--is-ancestor', sha, 'origin/main').status !== 0)
      throw new Error(`${sha.slice(0, 9)} is not on main: the beta goes back only to a commit main has had`);
    askBack(paths, { sha, bad: current });
    console.log(
      `asked: the supervisor moves the beta back to ${sha.slice(0, 9)} within 15 seconds and holds it until main moves past its current commit (${paths.backTo}); status: beta-host.mjs status`,
    );
    return;
  }
  if (cmd === 'backup') {
    const r = spawnSync(process.execPath, [path.join(HERE, 'beta-backup.mjs'), 'run', '--root', paths.root], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
  if (cmd === 'stop') process.exit(await stopStack(paths));
  if (cmd === 'owner-walk') {
    // One walk opted in to the owner's wallet provider (#11567): the walker account with this email gets its wallet
    // there; `--clear` takes the opt-in back. Either restarts the stack whole in the next round (stackSettings).
    if (rest[0] === '--clear') {
      fs.rmSync(paths.ownerWalk, { force: true });
      console.log('owner-walk: cleared; walkers get the TEST provider again from the next round');
      return;
    }
    const email = walkerEmail(rest[0]);
    if (!email) throw new Error(`owner-walk needs a walker's TEST email: ${AGENTS_INVITE_PREFIX}…@local-test.invalid`);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(paths.ownerWalk, `${email}\n`);
    console.log(`owner-walk: ${email} gets its wallet at the owner's provider from the next round, which restarts the stack`);
    return;
  }
  if (cmd === 'revoke') {
    // Remove one tester (#12398): their Access email (or their token) off the invite list for good, their live sessions
    // on the beta stack ended (beta-invited.mjs revoke). Their Cloudflare Access seat is the owner's to remove.
    const token = TOKEN_RE.test(rest[0] ?? '') ? rest[0] : viewerToken(rest[0]);
    if (!token) throw new Error("revoke needs the tester's Access email: beta-host.mjs revoke <email>");
    const r = spawnSync(
      process.execPath,
      [path.join(HERE, 'beta-invited.mjs'), 'revoke', token, '--root', paths.root, '--checkout', paths.checkout],
      { env: stackEnv(paths), stdio: 'inherit' },
    );
    process.exit(r.status ?? 1);
  }
  // The journey-style test of the invited testers' approval and funds (#10243); it reads its own flags.
  if (cmd === 'invited-test') return void (await import('./beta-invited.journey.mjs'));
  if (cmd === 'install') {
    if (process.platform !== 'linux') throw new Error('install writes a systemd user service: Linux only');
    const noCheckout = ensureCheckout(paths);
    if (noCheckout) throw new Error(noCheckout);
    if (!fs.existsSync(path.join(paths.checkout, 'tooling', 'beta', 'beta-host.mjs')))
      throw new Error(`the beta checkout (${paths.checkout}) has no tooling/beta/beta-host.mjs: install once it is on main`);
    fs.mkdirSync(path.dirname(paths.unit), { recursive: true });
    fs.writeFileSync(paths.unit, unitText(paths));
    if (fs.existsSync(paths.tunnelUnit)) {
      fs.mkdirSync(path.dirname(paths.tunnelDropIn), { recursive: true });
      fs.writeFileSync(paths.tunnelDropIn, tunnelDropInText());
    }
    for (const args of [['daemon-reload'], ['enable', '--now', 'intafaced-beta.service']]) {
      const r = spawnSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
      if (r.status !== 0) process.exit(r.status ?? 1);
    }
    console.log(`installed ${paths.unit}; status: node tooling/beta/beta-host.mjs status`);
    return;
  }
  console.error(
    'usage: beta-host.mjs serve | round | move | back [<sha>] | check [--state <dir>] [--hosted <beta-host>] | status | testers [--json] | backup | stop | install | invited-test [--watch] | owner-walk <email> | owner-walk --clear | revoke <email>',
  );
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`beta: ${err.message}`);
    process.exit(1);
  });
}
