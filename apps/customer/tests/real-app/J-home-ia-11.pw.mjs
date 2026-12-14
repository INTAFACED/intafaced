// World: restart, stack
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { APEX_DESCRIPTOR } from '../../deployment/host-dispatch.mjs';
import { founderTotp, makeContext, stackFounderScopes } from '../../../../tooling/scripts/local-test-gates.mjs';
import { LOCAL_TEST_DEVICE_KEY } from '../../../../tooling/scripts/local-test-device.mjs';
import { FOUNDER_VAULT_NAME, foundersEnrolled } from '../../../../tooling/scripts/local-test-founders.mjs';
import { localStackState, stackCustodyLayer } from '../../../../tooling/scripts/local-test-state.mjs';
import { MARKET_OFF_CUSTODY_OFF } from '../../../../tooling/scripts/local-test-market.mjs';
import { deviceCodesMailedTo, OUTBOX_NAME } from '../../../../tooling/scripts/local-test-entry.mjs';
import {
  HOME_NOTICE_TITLE,
  HOME_PARTNER_AMOUNT,
  HOME_PARTNER_ASSET,
  HOME_TRANSFER_AMOUNT,
  HOME_VENUE_AMOUNT,
  HOME_VENUE_ASSET,
} from '../../../../tooling/scripts/local-test-home.mjs';
import { CUSTODY_OFF_SEED, readHomeWallet } from '../../../../tooling/scripts/local-test-seed.mjs';
import { ADMIN, assertAdminUp } from './admin.mjs';
import { COMPOSE, composeSteps, run, seedService } from './tester-compose.mjs';
import { NOTICE_DRAIN_MINUTES } from './notices.mjs';
import { EDGE, ORIGIN as CUSTOMER, ROOT, fromUnits, restartService, stackUrl, toUnits } from './stack.mjs';
import { CHAIN_ID, connectWhenAsked, testChain } from './dex.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { partnerMainBalance } from './partner.mjs';
import { sameDecimal, venueBalance, venueForThisFile, venueInfo } from './venue.mjs';

// J-home-ia-11, in the running app (docs/roadmap/journeys.json): I bring up a test build and sign in as a founder (tester
// entry). Tests titled "J-home-ia-11 #<n>" prove a whole step. The journey starts from a compose up with the `tester`
// profile; the real-app run starts the same services with `pnpm local:stack`, so the steps read the compose files for the
// seed service's wiring and run the seed's own scripts, which refuse anything but a local dev or test build.
// #5 runs on the stack's LOCAL TEST hosts (local-test-stack.mjs localTestHosts: its own loopback sites, labelled TEST),
// never on an owner's hosts: no deployment is named on this stack. The apex there is a TEST stand-in the stack writes
// (the real apex is built outside this repo), so it proves the check, not the apex's build; the app and join hosts serve
// this repo's own builds. The deployed hosts are their own #5 test (below), red by name (BLOCKED deployed_hosts) until
// they serve their builds; in that mode the check refuses a TEST apex, so only the real apex can turn it green.
const J = 'J-home-ia-11';
// The stack's own rule for its state folder (LOCAL_STACK_STATE, else per user, else /var/lib as root).
const STATE = localStackState();
const OUTBOX = path.join(STATE, OUTBOX_NAME);
// The stack's TEST apex stand-in (not the real apex build), its invitation site (the join host) and the Customer server (the app host): localTestHosts.
const APEX = stackUrl('apex');
const INVITATION = stackUrl('invitation');

test.describe.configure({ mode: 'default' });

/** Home's bell, pressed: the inbox's rows, one tap from Home's one-row card. */
async function openBell(page) {
  await page.getByTestId('tb-bell').click();
  const inbox = page.getByTestId('nf-pop');
  await expect(inbox.getByTestId('nf-row').first()).toBeVisible();
  return inbox;
}

/** Zero visible "TEST" tags on customer screens: no element whose whole text is TEST. */
async function expectNoTestTag(page) {
  await expect(page.getByText('TEST', { exact: true })).toHaveCount(0);
}

/** The documented tester step (tooling/scripts/local-test-entry.mjs) for founder a: the one value it prints after `label`. */
const ENTRY_SCRIPT = 'tooling/scripts/local-test-entry.mjs';
function entry(cmd, label) {
  const done = run(ENTRY_SCRIPT, [cmd, 'a'], { LOCAL_TEST: '1' });
  expect(done.status, done.out).toBe(0);
  const value = new RegExp(`${label}: (\\d{6})`).exec(done.out)?.[1];
  expect(value, done.out).toBeTruthy();
  return value;
}

/** How many device codes identity has mailed to `email` in the stack's LOCAL-TEST outbox. */
const deviceMails = (email) => deviceCodesMailedTo(existsSync(OUTBOX) ? readFileSync(OUTBOX, 'utf8') : '', email).length;

/** A pattern for exactly `text`, a whole line with `flags` 'm'. */
const exactly = (text, flags = '') => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, flags);
/** What the test-content seed says it has made on this stack. */
// The sections `status` prints, one per room the seed fills, in its order. Custody off (the launch build's switch) the
// seed loads no Earn pools or Loans products, which hold a person's money in our ledger (local-test-seed.mjs applyAll).
const SEEDED_ROOMS = ['pools', 'products', 'house', 'method', 'home'];
const SEEDED_ROOMS_CUSTODY_OFF = ['house', 'method', 'home'];
const sections = (out) => [...out.matchAll(/^([a-z]+):$/gm)].map((m) => m[1]);
const withoutClock = (out) => out.replace(/^as of .*$/m, '');
/** What the seed made, read back by `status` (which must exit 0 with its header), without its clock line. */
function content() {
  const read = seedStatus();
  expect(read.status, read.out).toBe(0);
  expect(read.out).toMatch(/^LOCAL TEST content$/m);
  return withoutClock(read.out);
}
const seedStatus = () => run('tooling/scripts/local-test-seed.mjs', ['status', '--state', STATE], { LOCAL_TEST: '1' });

/** The founder vault on this stack (founders.json): the founders' sign-in details, which no page may show. */
function vault() {
  return JSON.parse(readFileSync(path.join(STATE, FOUNDER_VAULT_NAME), 'utf8'));
}

// The seed service's own entrypoint (local-tester-seed.mjs), run with the TEST content steps its compose command names
// (apply, home, status), on a test build, with its compose environment's LOCAL_STACK_STATE and NODE_ENV. Its founder
// steps (init, enrol) are not run here: the journeys stack enrols its
// founder pair itself (local-test-stack.mjs, through the founder seed's own enrolment), and `init` refuses a machine that
// already has founder files, so #1 reads the pair back instead. The journeys stack loads the TEST content with `apply`
// alone, which makes no Home content, so every other journey starts from an empty notice board (J-home-ia-06). Here the
// notice is open for NOTICE_MINUTES rather than the tester's 30 days, inside the NOTICE_DRAIN_MINUTES that J-home-ia-06
// waits for leftover notices, so in either order in a shard it waits this one out. The seed publishes it last, after the
// TEST money and its inbox row. The run may take as long as `home`'s own wait (150 s for the row).
/** svc-bank's TEST partner bank's own name (`partner/test-partner.ts`). */
const PARTNER_BANK = 'TEST partner bank';
/** The TEST chain's network (CHAIN_ID 84532), as the app names it (packages/contracts protocol-blockers KNOWN_NETWORKS). */
const NETWORK = 'Base Sepolia test network';
const NOTICE_MINUTES = String(NOTICE_DRAIN_MINUTES - 2);
const SEED_ENTRY = 'tooling/scripts/local-tester-seed.mjs';
let contentSteps;
let seedRun;
// The tester's TEST adapters, on for this file and put back after it (the journeys stack starts with them off): svc-trade's
// user-venue door and its TEST venue, where founder a's TEST wallet has its venue funds, and svc-ops' TEST price list
// (USDC and USDT at 1), which Home's total values them at. Both before the seed runs, so `home` reaches the venue.
venueForThisFile(test);
test.beforeAll(async () => {
  test.setTimeout(240_000);
  await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: 'test' });
});
test.afterAll(async () => {
  test.setTimeout(240_000);
  await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: null });
});
test.beforeAll(() => {
  test.setTimeout(8 * 60_000);
  const seed = seedService();
  contentSteps = seed ? composeSteps(seed.block).filter((step) => step.startsWith('local-test-seed.mjs ')) : [];
  // As the service runs it: the state folder from LOCAL_STACK_STATE and NODE_ENV development (its compose environment).
  seedRun = run(
    SEED_ENTRY,
    [...contentSteps, '--notice-minutes', NOTICE_MINUTES],
    { APP_ENV: 'test', NODE_ENV: 'development', LOCAL_STACK_STATE: STATE },
    { timeout: 7 * 60_000 },
  );
});

test(`${J} #1 the tester profile starts healthy services, and its seed service runs once and reports what it made`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(8 * 60_000);
  // Every service the stack started answers, and Edge routes to them (opened in a browser for the step's picture).
  const readyRes = await page.goto(`${EDGE}/ready`);
  expect(readyRes?.status()).toBe(200);
  const ready = JSON.parse(await page.locator('pre').first().innerText());
  expect(ready.ready).toBe(true);
  await stepPicture();
  // Each service the stack started, one row each in its own health table, answers its health check.
  const table = run('tooling/scripts/local-test-stack.mjs', ['status'], { LOCAL_STACK_STATE: STATE });
  expect(table.status, table.out).toBe(0);
  // A row's name may carry a TEST mark (`chain (TEST)`, `team-tls (TEST)`), which is not its port. A row with no process
  // reads `-` for its PID (a TEST venue the stack left off), and is still read, so its health is checked below.
  const rows = [...table.out.matchAll(/^ {2}(\S+)(?: \(TEST\))? +\S+ +(\d+|owned|-) +(.+)$/gm)].map((m) => [m[1], m[3].trim()]);
  const names = rows.map(([name]) => name);
  expect(new Set(names).size, 'one row per service').toBe(names.length);
  // Against the stack's own inventory of what it started (its marker's ports), each exactly once.
  const marker = JSON.parse(readFileSync(path.join(STATE, 'LOCAL-TEST-STACK.json'), 'utf8'));
  // The TEST adapters behind a service's outside door have rows of their own; the stack starts the venues only with the
  // user-venue switch on, so one it left off reads "off". The wallet provider starts with every full stack.
  const ADAPTERS = ['test-venue', 'test-venue-b', 'test-wallet-provider'];
  const PLAIN = ['postgres', 'nats', 'video-store', 'rail-statements', 'customer', 'invitation', 'apex', 'admin', 'team-tls', ...ADAPTERS];
  const started = Object.keys(marker.ports)
    .filter((name) => name !== 'natsMonitor')
    .map((name) => (PLAIN.includes(name) ? name : `svc-${name}`));
  // Two rows are not ports of the marker: the TEST chain (when anvil is found) and the TEST market maker. Their health
  // is still checked below.
  const NOT_PORTS = ['chain', 'market-maker'];
  expect(names.filter((name) => !NOT_PORTS.includes(name)).sort()).toEqual([...started].sort());
  // The TEST market maker quotes on our own order book, which is off with custody off (the launch build's switch), so a
  // custody-off stack never starts it and its row says exactly that; custody on it runs and answers ok.
  const custodyOff = stackCustodyLayer(STATE) === 'off';
  const healthy = (name) =>
    name === 'market-maker' && custodyOff
      ? exactly(MARKET_OFF_CUSTODY_OFF)
      : ADAPTERS.includes(name) && name !== 'test-wallet-provider'
        ? /^(ok|off)\b/
        : /^ok\b/;
  for (const [name, health] of rows) expect(health, `${name} health`).toMatch(healthy(name));

  // The tester profile's seed service: off unless asked, it runs the founder step (enrol the local test pair, pin it
  // in identity, confirm their emails), the founders' TEST verification, the TEST transfer limits and the test-content seed (apply, then home), in that order, and refuses any APP_ENV but dev or test.
  const seed = seedService();
  expect(seed, `no compose file (${COMPOSE.join(', ')}) has a seed service`).not.toBeNull();
  expect(seed.block).toMatch(/profiles:\s*\[?\s*['"]?tester['"]?/);
  // Configured to run once: never restarted after it exits (J-home-ia-11-compose.pw.mjs counts its one container).
  expect(seed.block).toMatch(/^ {4}restart: 'no'$/m);
  expect(seed.block).toContain(`'node',\n        '${SEED_ENTRY}',`);
  expect(composeSteps(seed.block)).toEqual([
    'local-tester-founders.mjs enrol',
    'local-test-gates.mjs verify',
    'local-test-gates.mjs terms',
    'local-test-seed.mjs apply',
    'local-test-seed.mjs home',
    'local-test-seed.mjs status',
  ]);

  // The founder steps' result on this stack: both founders have an account and a confirmed second factor.
  expect(foundersEnrolled(vault())).toBe(true);

  // The entrypoint (run above) ran each content step once, in the command's order, and ended with what it made.
  expect(seedRun.status, seedRun.out).toBe(0);
  const ran = [...seedRun.out.matchAll(/^seed: (local-[a-z-]+\.mjs [a-z]+)$/gm)].map((m) => m[1]);
  expect(ran).toEqual(['local-test-seed.mjs apply', 'local-test-seed.mjs home', 'local-test-seed.mjs status']);
  expect(seedRun.out).toMatch(/^seed: done \(3 steps\)$/m);
  // What `home` made for founder a, with nothing on our ledger: a TEST wallet funded on the TEST chain, its TEST venue
  // funds, a TEST balance at the TEST partner bank and founder b's TEST payment there, which files the one inbox row.
  const [{ handle: founder }, { handle: sender }] = vault().founders;
  const wallet = readHomeWallet(STATE);
  expect(wallet?.address, 'the seed kept no TEST home wallet in the state folder').toMatch(/^0x[0-9a-f]{40}$/);
  const venue = await venueInfo();
  expect(seedRun.out).toMatch(
    new RegExp(`^home wallet: ${wallet.address} on the TEST chain, (funded with TEST ETH and TEST USD|already funded)$`, 'm'),
  );
  expect(seedRun.out).toMatch(
    new RegExp(
      `^home venue: ${HOME_VENUE_AMOUNT} ${HOME_VENUE_ASSET} at ${venue.displayName} for ${wallet.address}, (credited|already there)$`,
      'm',
    ),
  );
  expect(seedRun.out).toContain(
    `home partner: ${HOME_PARTNER_AMOUNT} ${HOME_PARTNER_ASSET} at ${PARTNER_BANK} for ${founder}, and ${HOME_TRANSFER_AMOUNT} ${HOME_PARTNER_ASSET} from ${sender}`,
  );
  // The notice ran on this run: published by it, not skipped as already open.
  expect(seedRun.out).toContain(`home notice: ${HOME_NOTICE_TITLE} published`);
  expect(seedRun.out).toContain(`home inbox: 1 transfer-received row for ${founder}`);

  // What it made, read back from each source by the closing `status` step and again here: the wallet, the venue's own
  // figure, the partner's own figure (what it paid in and founder b's payment), the published TEST notice and exactly one
  // transfer-received inbox row, beside the Earn and Loans content (custody on only), Convert and P2P content.
  const report = seedStatus();
  expect(report.status).toBe(0);
  const partnerHeld = fromUnits(toUnits(HOME_PARTNER_AMOUNT) + toUnits(HOME_TRANSFER_AMOUNT));
  for (const out of [seedRun.out, report.out]) {
    expect(out).toContain(`  wallet  ${wallet.address}`);
    expect(out).toContain(`  venue  ${HOME_VENUE_AMOUNT} ${HOME_VENUE_ASSET}  ${venue.displayName}`);
    const held = new RegExp(`^ {2}partner {2}(\\S+) ${HOME_PARTNER_ASSET} {2}${PARTNER_BANK} {2}${founder}$`, 'm').exec(out)?.[1];
    expect(held && sameDecimal(held, partnerHeld), `partner line ${held} is not ${partnerHeld}:\n${out}`).toBe(true);
    expect(out).toContain(`  notice  ${HOME_NOTICE_TITLE}  published`);
    expect(out).toContain(`  inbox  1 transfer-received row  ${founder}`);
  }
  // The rooms the seed fills, each once: Earn's pools, Loans' products, the house inventory, the P2P method and Home.
  const rooms = custodyOff ? SEEDED_ROOMS_CUSTODY_OFF : SEEDED_ROOMS;
  expect(sections(report.out)).toEqual(rooms);
  const before = withoutClock(report.out);

  // A second run of the same entrypoint makes nothing new in any seeded room: apply creates no pool or product, the house
  // postings, the venue deposit, the partner pay-ins and founder b's payment are keyed on their business keys, the wallet
  // is funded only while it holds no TEST ETH, and the notice is still open, so `home` skips it. status then reads every
  // room exactly as before.
  const again = run(
    SEED_ENTRY,
    [...contentSteps, '--notice-minutes', NOTICE_MINUTES],
    { APP_ENV: 'test', NODE_ENV: 'development', LOCAL_STACK_STATE: STATE },
    { timeout: 7 * 60_000 },
  );
  expect(again.status, again.out).toBe(0);
  // Custody off, apply says it loads neither, by the seed's own words.
  const createdNone = (room) =>
    custodyOff ? exactly(`${room}: ${CUSTODY_OFF_SEED}`, 'm') : new RegExp(`^${room}: created 0, skipped \\d+$`, 'm');
  expect(again.out).toMatch(createdNone('earn pools'));
  expect(again.out).toMatch(createdNone('loan products'));
  expect(again.out).toContain(`home notice: ${HOME_NOTICE_TITLE} skipped`);
  expect(again.out).toContain(`home wallet: ${wallet.address} on the TEST chain, already funded`);
  expect(again.out).toContain(`home inbox: 1 transfer-received row for ${founder}`);
  const after = seedStatus();
  expect(after.status, after.out).toBe(0);
  expect(sections(after.out)).toEqual(rooms);
  expect(withoutClock(after.out)).toBe(before);
});

test(`${J} #2 the documented sign-in steps get the founder in with founder scopes, and the founder console opens`, async ({ page }) => {
  // The sign-in page of a non-live build says how a tester gets in: where the founder vault file is and how to print a
  // one-time code. It never shows a password, a second-factor secret or a code.
  await page.goto('/login');
  const panel = page.getByRole('region', { name: 'Tester build' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(FOUNDER_VAULT_NAME);
  await expect(panel).toContainText(/one-time code/i);
  const text = await panel.innerText();
  // The panel's steps are the ones this test then follows: the console's /login, the handle and password from the vault,
  // the one-time code command, and the device code command when the console asks to authorise the browser.
  expect(text).toMatch(/founder console[^\n]*at \/login/);
  expect(text).toContain(`handle and password from ${FOUNDER_VAULT_NAME}`);
  expect(text).toContain(`node ${ENTRY_SCRIPT} code a`);
  expect(text).toContain(`node ${ENTRY_SCRIPT} device a`);
  for (const founder of vault().founders) {
    for (const secret of [founder.password, founder.totpSecret].filter(Boolean)) expect(text).not.toContain(secret);
  }

  // Following those steps in a browser identity has never seen, with no cookie or device put in by the test: the founder
  // signs in to the console with password and a one-time code, identity asks for this browser to be authorised and mails a
  // device code to the founder's address, and the founder enters it.
  // (The run's customer-app device cookie, scoped to the customer's identity path, never reaches the console.)
  test.setTimeout(180_000);
  await assertAdminUp();
  expect(await page.context().cookies(new URL('/', ADMIN).href)).toEqual([]);
  const founder = vault().founders[0];
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email or handle').fill(founder.handle);
  await page.getByLabel('Password').fill(founder.password);
  await page.getByLabel('Authenticator or recovery code').fill(entry('code', 'one-time code'));
  const mailed = deviceMails(founder.email);
  await page.locator('button[type=submit]').click();
  await expect(page.getByRole('heading', { name: 'Authorise this browser' })).toBeVisible({ timeout: 20_000 });
  // This sign-in's own code, never an older one still in the outbox.
  await expect.poll(() => deviceMails(founder.email), { timeout: 15_000 }).toBeGreaterThan(mailed);
  await page.getByLabel('Device code from the email').fill(entry('device', 'device code for \\S+'));
  await page.getByRole('button', { name: 'Approve this browser' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await expect(page.getByRole('main')).toBeVisible();

  // Founder scopes: the console reads the founder directory with this session, a door svc-ops opens only to a founder
  // session's ops scopes, and its session bar names this founder by the directory's own name.
  const owners = await page.request.get(`${ADMIN}/api/crm?view=owners`);
  expect(owners.status()).toBe(200);
  // The same door with no founder session refuses with its one typed code, so the 200 above is this session's.
  const unsigned = await fetch(`${ADMIN}/api/crm?view=owners`);
  expect(unsigned.status).toBe(401);
  expect((await unsigned.json()).code).toBe('admin.session_required');
  const name = (await owners.json()).owners.find((owner) => owner.userId === founder.userId)?.displayName;
  expect(name).toMatch(/^(Nitro|Phantom)$/);
  await expect(page.locator(`.adm-session > span[title="${founder.userId}"]`)).toHaveText(name);

  // The founder scopes read back from identity itself: the same founder, signed in with the same password and second
  // factor as the console's server signs in, gets an access token from identity carrying every founder scope this stack
  // configures (local-stack-services/identity.mjs), with the second factor recorded.
  const ctx = await makeContext({ log: () => {} });
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      identifier: founder.handle,
      password: founder.password,
      deviceKey: LOCAL_TEST_DEVICE_KEY,
      totpCode: await founderTotp(ctx, 'a', founder.totpSecret),
    }),
  });
  expect(login.status).toBe(200);
  const accessToken = (await login.json())?.result?.data?.accessToken;
  expect(typeof accessToken).toBe('string');
  const claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
  expect(claims.sub).toBe(founder.userId);
  expect(claims.mfa).toBe(true);
  expect(claims.scopes).toEqual(expect.arrayContaining(await stackFounderScopes(ctx.paths.stateDir)));
});

/** svc-ops' published prices, as anyone reads them (the read is public). */
async function publishedPrices() {
  const res = await fetch(`${EDGE}/api/ops/trpc/valuation.prices`, { headers: { origin: CUSTOMER } });
  const body = await res.json();
  expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

/** A USD amount in units (18 places), rounded half up once to cents and written as Home writes it: "$1,234.50". */
function cents(units) {
  const rounded = (units + 5n * 10n ** 15n) / 10n ** 16n;
  const text = rounded.toString().padStart(3, '0');
  return `$${text.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${text.slice(-2)}`;
}

test(`${J} #3 the founder's Home shows a wallet with venue funds and a partner balance in the total from the seeded test-stack adapters naming each source, a seeded notice and one inbox row, with zero visible TEST tags`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  expect(seedRun.status, seedRun.out).toBe(0);
  const founder = vault().founders[0];
  // The tester's own browser wallet holds the TEST wallet the seed made (its key is in the stack's state folder, as the
  // founder's password is), on the stack's TEST chain; the founder signs in with the documented steps' handle, password and
  // one-time code, and Home asks for the wallet to be connected.
  const wallet = readHomeWallet(STATE);
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: wallet.privateKey, rpcUrl: testChain().gateUrl });
  const ctx = await makeContext({ log: () => {} });
  await page.goto('/login?redirect=%2Fhome');
  await page.fill('input[name=identifier]', founder.handle ?? founder.email);
  await page.fill('input[name=password]', founder.password);
  await page.fill('input[name=totp]', await founderTotp(ctx, 'a', founder.totpSecret));
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/home$/);
  const standing = page.getByTestId('home-standing');
  await connectWhenAsked(page, standing);
  await expect(standing.locator('[data-testid="standing-part"][data-state="reading"]')).toHaveCount(0, { timeout: 30_000 });
  const show = page.getByRole('button', { name: 'Show balances', exact: true }).first();
  if (await show.isVisible()) await show.click();
  await expect(page.getByRole('button', { name: 'Hide balances', exact: true }).first()).toBeVisible();

  // Each part of the total names the test-stack adapter it is read from, with that source's own figures, and carries no
  // TEST tag: zero visible "TEST" on customer screens.
  const part = (id) => standing.locator(`[data-testid="standing-part"][data-part="${id}"]`);
  const venue = await venueInfo();
  const named = [
    ['wallet', `Your wallet on ${NETWORK}`, NETWORK],
    ['venue', `Your venue account on ${venue.displayName}`, venue.displayName],
    ['partner', `Your account at ${PARTNER_BANK}`, PARTNER_BANK],
  ];
  for (const [id, label, adapter] of named) {
    await expect(part(id)).toHaveAttribute('data-state', 'read');
    await expect(part(id).getByTestId('standing-part-label')).toHaveText(label);
    await expect(part(id).getByText('TEST', { exact: true })).toHaveCount(0);
    await expect(part(id).getByTestId('standing-part-adapter')).toHaveText(`from ${adapter}`);
  }
  // The wallet holds the TEST chain's TEST ETH and TEST USD; neither has a published price, so it is named, never $0.
  await expect(part('wallet')).toHaveAttribute('data-value-usd', '');
  await expect(part('wallet').getByTestId('standing-part-amounts')).toContainText('ETH');
  await expect(part('wallet').getByTestId('standing-part-amounts')).toContainText('TESTUSD');
  // The venue's own figure and the partner's own book, at the published TEST prices, to the cent; the total is their sum.
  const prices = await publishedPrices();
  expect(prices).toMatchObject({ published: true, test: true });
  const price = new Map(prices.prices.map((row) => [row.asset, toUnits(row.usd)]));
  const venueHeld = (await venueBalance(wallet.address, HOME_VENUE_ASSET)).total;
  expect(sameDecimal(venueHeld, HOME_VENUE_AMOUNT), `the TEST venue holds ${venueHeld} ${HOME_VENUE_ASSET}`).toBe(true);
  const partnerHeld = await partnerMainBalance(founder.userId, HOME_PARTNER_ASSET);
  expect(sameDecimal(partnerHeld, fromUnits(toUnits(HOME_PARTNER_AMOUNT) + toUnits(HOME_TRANSFER_AMOUNT)))).toBe(true);
  const venueUsd = (toUnits(venueHeld) * price.get(HOME_VENUE_ASSET)) / 10n ** 18n;
  const partnerUsd = (toUnits(partnerHeld) * price.get(HOME_PARTNER_ASSET)) / 10n ** 18n;
  await expect(part('venue').getByTestId('standing-part-value')).toHaveText(cents(venueUsd));
  await expect(part('partner').getByTestId('standing-part-value')).toHaveText(cents(partnerUsd));
  const total = standing.getByTestId('standing-figure').locator('[data-slot="hero-number"] [role=img]');
  await expect(total).toHaveAttribute('aria-label', cents(venueUsd + partnerUsd));
  // The total carries no TEST tag.
  await expect(standing.getByText('TEST', { exact: true })).toHaveCount(0);

  // One seeded notice, the one the seed published (drafted by one founder and published by the other).
  const shown = page.getByTestId('home-notice').filter({ hasText: HOME_NOTICE_TITLE });
  await expect(shown).toHaveCount(1);
  await expect(shown.getByTestId('home-notice__title')).toContainText(HOME_NOTICE_TITLE);
  expect(HOME_NOTICE_TITLE, 'project-state decision PR #4936: zero visible TEST on customer screens, J-home-ia-11 #3 named').not.toMatch(
    /\bTEST\b/i,
  );
  await expect(shown.getByTestId('home-notice__title')).not.toContainText(/\bTEST\b/i);
  // Zero visible TEST tags anywhere on Home: no tag element, and no element whose whole text is TEST.
  await expectNoTestTag(page);
  // One inbox row behind Home's bell, the one svc-notify filed for founder b's payment, with no TEST tag beside the amount.
  const inbox = await openBell(page);
  const row = inbox.getByTestId('nf-row').filter({ hasText: `${HOME_TRANSFER_AMOUNT} ${HOME_PARTNER_ASSET}` });
  await expect(row).toHaveCount(1);
  await expect(row.getByText('TEST', { exact: true })).toHaveCount(0);
  await expectNoTestTag(page);
  // The bell shows the newest rows, so the inbox's own count is read from the services: exactly one row for that payment.
  const status = seedStatus();
  expect(status.status, status.out).toBe(0);
  expect(status.out).toContain(`  inbox  1 transfer-received row  ${founder.handle}`);
  await stepPicture();
});

test(`${J} #4 the same image started as staging or production: the seed service exits with an error and creates nothing`, async ({
  page,
  stepPicture,
}) => {
  // The refused starts (each a node run) and then the founder's sign-in and Home: as long as #3's own budget.
  test.setTimeout(240_000);
  const secrets = path.join(ROOT, '.env.founder-secrets.local');
  const secretsAt = () => (existsSync(secrets) ? statSync(secrets).mtimeMs : null);
  const founderVault = path.join(STATE, FOUNDER_VAULT_NAME);
  const vaultText = () => (existsSync(founderVault) ? readFileSync(founderVault, 'utf8') : null);
  const secretsBefore = secretsAt();
  const vaultBefore = vaultText();
  expect(vaultBefore, `${founderVault} is the enrolled founder vault`).not.toBeNull();
  const contentBefore = content();

  for (const appEnv of ['staging', 'production']) {
    // The founder seed refuses before reading or writing anything, with its own refusal exit, 1 (local-founder-seed.test.mjs).
    const founders = run('tooling/scripts/local-founder-seed.mjs', ['init'], { INTAFACED_LOCAL_FOUNDER: '1', APP_ENV: appEnv });
    expect(founders.status, founders.out).toBe(1);
    expect(founders.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
    // The test-content seed refuses before any database or ledger call.
    const content = run('tooling/scripts/local-test-seed.mjs', ['apply', '--state', STATE], { LOCAL_TEST: '1', APP_ENV: appEnv });
    expect(content.status, content.out).toBe(2);
    expect(content.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
    // So does its Home step, which the seed service runs after apply.
    const home = run('tooling/scripts/local-test-seed.mjs', ['home', '--state', STATE], { LOCAL_TEST: '1', APP_ENV: appEnv });
    expect(home.status, home.out).toBe(2);
    expect(home.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
  }
  expect(secretsAt()).toBe(secretsBefore);
  expect(vaultText()).toBe(vaultBefore);
  expect(content()).toBe(contentBefore);

  // The seed service itself refuses to start: its entrypoint, run with that APP_ENV, exits non-zero.
  const seed = seedService();
  expect(seed, `no compose file (${COMPOSE.join(', ')}) has a seed service`).not.toBeNull();
  const entry = /tooling\/scripts\/[\w.-]+\.mjs/.exec(seed.block)?.[0];
  expect(entry, 'the seed service names no script').toBeTruthy();
  for (const appEnv of ['staging', 'production']) {
    const started = run(entry, [], { APP_ENV: appEnv });
    expect(started.status, started.out).toBe(2);
    expect(started.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
  }
  // Its default steps start with the founder seed's init, so the founder files are re-read too.
  expect(secretsAt()).toBe(secretsBefore);
  expect(vaultText()).toBe(vaultBefore);
  expect(content()).toBe(contentBefore);

  // In the app: the founder signs in with the same details as before the refused starts (the vault is unchanged) and Home
  // shows only what the test build's seed made in #3, one inbox row: the refused starts added nothing.
  const founder = vault().founders[0];
  const ctx = await makeContext({ log: () => {} });
  await page.goto('/login?redirect=%2Fhome');
  await page.fill('input[name=identifier]', founder.handle ?? founder.email);
  await page.fill('input[name=password]', founder.password);
  await page.fill('input[name=totp]', await founderTotp(ctx, 'a', founder.totpSecret));
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/home$/);
  const inbox = await openBell(page);
  const row = inbox.getByTestId('nf-row').filter({ hasText: `${HOME_TRANSFER_AMOUNT} ${HOME_PARTNER_ASSET}` });
  await expect(row).toHaveCount(1);
  await expect(row.getByText('TEST', { exact: true })).toHaveCount(0);
  await expectNoTestTag(page);
  // Read again after the page: still exactly the one row the test build's seed filed.
  expect(content()).toBe(contentBefore);
  await stepPicture();
});

/** `pnpm local:stack restart customer`, with `env` on top; the stack re-runs its LOCAL TEST host check as it starts. */
const restartCustomer = (env = {}) =>
  run('tooling/scripts/local-test-stack.mjs', ['restart', 'customer'], { LOCAL_STACK_HOSTS: '', ...env });
const HOST_RECEIPT = path.join(STATE, 'host-dispatch.json');
// The host check's build id: the first 16 hex of the sha256 of what the host served (host-dispatch.mjs).
const buildIdOf = (body) => createHash('sha256').update(body).digest('hex').slice(0, 16);
/** The Customer build the stack serves: a saved folder override (customer-dist), else this checkout's own build. */
function customerDist() {
  const saved = path.join(STATE, 'customer-dist.json');
  return existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')).path : path.join(ROOT, 'apps', 'customer', 'dist');
}

/** The receipt the Customer server publishes at /host-dispatch.json, or null when it answers with anything but JSON. */
async function publishedReceipt(page) {
  const published = await page.request.get('/host-dispatch.json');
  const isReceipt = published.ok() && (published.headers()['content-type'] ?? '').includes('application/json');
  return isReceipt ? await published.json() : null;
}

test(`${J} #5 the apex, app and join hosts are checked: a receipt of three served hosts, or a typed refusal naming the host`, async ({
  page,
}) => {
  test.setTimeout(6 * 60_000);
  const check = 'apps/customer/deployment/host-dispatch.mjs';
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'host-dispatch-')), 'host-dispatch.json');

  // The deployment check: a blank host setting is refused by name and nothing is fetched.
  const blank = run(check, ['--out', out], { INTAFACED_APEX_HOST: '', INTAFACED_APP_HOST: '', INTAFACED_JOIN_HOST: '' });
  expect(blank.status).toBe(1);
  for (const role of ['apex', 'app', 'join']) expect(blank.out).toContain(`host.${role}_unset`);
  expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ status: 'refused' });

  // A host that does not answer is "not served", naming it, never a pass.
  const dark = run(check, ['--out', out], {
    INTAFACED_APEX_HOST: 'https://127.0.0.1:9',
    INTAFACED_APP_HOST: 'https://127.0.0.1:9',
    INTAFACED_JOIN_HOST: 'https://127.0.0.1:9',
  });
  expect(dark.status).toBe(1);
  const receipt = JSON.parse(readFileSync(out, 'utf8'));
  expect(receipt.status).toBe('refused');
  expect(receipt.hosts.map((host) => [host.role, host.host, host.result])).toEqual([
    ['apex', 'https://127.0.0.1:9', 'host.not_served'],
    ['app', 'https://127.0.0.1:9', 'host.not_served'],
    ['join', 'https://127.0.0.1:9', 'host.not_served'],
  ]);

  // Its LOCAL TEST mode refuses anything but a dev or test APP_ENV, and writes nothing.
  const local = path.join(mkdtempSync(path.join(tmpdir(), 'host-dispatch-')), 'host-dispatch.json');
  for (const appEnv of ['staging', 'production']) {
    const refused = run(check, ['--local-test', '--out', local], {
      APP_ENV: appEnv,
      INTAFACED_APEX_HOST: APEX,
      INTAFACED_APP_HOST: CUSTOMER,
      INTAFACED_JOIN_HOST: INVITATION,
    });
    expect(refused.status, refused.out).toBe(2);
    expect(refused.out).toContain('host dispatch (TEST): all (not checked) host.local_test_refused');
    expect(existsSync(local)).toBe(false);
  }

  // On the stack's own sites: one host dark and two served names only the dark one; a host serving another site's build
  // is that host's wrong build, not served.
  const oneOff = [
    [{ INTAFACED_APEX_HOST: 'http://127.0.0.1:9' }, ['host.not_served', 'served', 'served']],
    [{ INTAFACED_APP_HOST: 'http://127.0.0.1:9' }, ['served', 'host.not_served', 'served']],
    [{ INTAFACED_JOIN_HOST: 'http://127.0.0.1:9' }, ['served', 'served', 'host.not_served']],
    [{ INTAFACED_APEX_HOST: INVITATION }, ['host.apex_wrong_build', 'served', 'served']],
    [{ INTAFACED_APP_HOST: INVITATION }, ['served', 'host.app_wrong_build', 'served']],
    [{ INTAFACED_JOIN_HOST: CUSTOMER }, ['served', 'served', 'host.join_wrong_build']],
  ];
  for (const [change, results] of oneOff) {
    const hosts = { INTAFACED_APEX_HOST: APEX, INTAFACED_APP_HOST: CUSTOMER, INTAFACED_JOIN_HOST: INVITATION, ...change };
    const checked = run(check, ['--local-test', '--out', local], { APP_ENV: 'test', ...hosts });
    expect(checked.status, checked.out).toBe(1);
    const got = JSON.parse(readFileSync(local, 'utf8'));
    expect(got).toMatchObject({ status: 'refused', test: true });
    expect(got.hosts.map((host) => [host.role, host.host, host.result])).toEqual([
      ['apex', hosts.INTAFACED_APEX_HOST, results[0]],
      ['app', hosts.INTAFACED_APP_HOST, results[1]],
      ['join', hosts.INTAFACED_JOIN_HOST, results[2]],
    ]);
  }

  // The blank case on the stack: restarted with its TEST hosts unset, the check names each host's typed refusal, the
  // receipt is gone, and the Help room shows no host as served. The finally puts the TEST hosts back.
  let restored;
  try {
    const unset = restartCustomer({ LOCAL_STACK_HOSTS: 'off' });
    expect(unset.status, unset.out).toBe(0);
    for (const role of ['apex', 'app', 'join'])
      expect(unset.out).toContain(`host dispatch (TEST): ${role} (not checked) host.${role}_unset`);
    expect(unset.out).toContain('host dispatch (TEST): no receipt written');
    expect(existsSync(HOST_RECEIPT)).toBe(false);
    expect(await publishedReceipt(page)).toBeNull();
    expect((await page.request.get('/host-dispatch.json')).status(), 'no receipt is published').toBe(404);
    await page.goto('/help');
    await page.getByRole('link', { name: 'Official channels and scam guides', exact: true }).click();
    await expect(page.getByTestId('host-dispatch')).toBeVisible();
    for (const role of ['apex', 'app', 'join'])
      await expect(page.getByTestId(`host-dispatch-${role}`)).toHaveAttribute('data-result', 'host.receipt_missing');
    await expect(page.getByTestId('host-dispatch-test')).toHaveCount(0);
  } finally {
    restored = restartCustomer();
  }
  // Asserted after the finally, so a failure above is the one reported.
  expect(restored.status, restored.out).toBe(0);
  expect(restored.out).toContain('host dispatch (TEST): receipt ');

  // The pass: a TEST receipt in which the apex, app and join hosts are each served, read back from what the Customer
  // server publishes and from the Help room, row by row, with its TEST label.
  const want = { apex: APEX, app: CUSTOMER, join: INVITATION };
  const served = await publishedReceipt(page);
  expect(served, 'the Customer server published no host dispatch receipt').not.toBeNull();
  expect(served).toMatchObject({ schemaVersion: 1, status: 'served', test: true });
  expect(served.hosts.map((host) => [host.role, host.host, host.result])).toEqual(
    Object.entries(want).map(([role, host]) => [role, host, 'served']),
  );
  expect(JSON.parse(readFileSync(HOST_RECEIPT, 'utf8'))).toEqual(served);
  // Each build id is the stack's own build: the apex stand-in's descriptor, and the Customer and invitation descriptors as
  // built on disk; the invitation index served at /join loads the invitation build's own assets.
  const buildIds = Object.fromEntries(served.hosts.map((host) => [host.role, host.buildId]));
  expect(buildIds.apex).toBe(buildIdOf(readFileSync(path.join(STATE, 'apex-test', 'apex-deployment.json'))));
  expect(buildIds.app).toBe(buildIdOf(readFileSync(path.join(customerDist(), 'customer-deployment.json'))));
  expect(buildIds.join).toBe(buildIdOf(readFileSync(path.join(ROOT, 'apps', 'invitation', 'dist', 'invitation-deployment.json'))));
  const join = await page.request.get(`${INVITATION}/join`);
  const joinBody = await join.text();
  const builtAssets = readFileSync(path.join(ROOT, 'apps', 'invitation', 'dist', 'index.html'), 'utf8').match(/\/assets\/[^"']+/g);
  expect(builtAssets?.length, 'the invitation build references its assets').toBeGreaterThan(0);
  for (const asset of builtAssets) expect(joinBody).toContain(asset);
  expect(new Set(Object.values(buildIds)).size, 'three distinct builds').toBe(3);
  await page.goto('/help');
  await page.getByRole('link', { name: 'Official channels and scam guides', exact: true }).click();
  await expect(page.getByTestId('host-dispatch')).toBeVisible();
  await expect(page.getByTestId('host-dispatch-test')).toHaveCount(0);
  for (const [role, host] of Object.entries(want)) {
    const row = page.getByTestId(`host-dispatch-${role}`);
    await expect(row).toHaveAttribute('data-result', 'served');
    await expect(row).toContainText(host);
    // The row names its loopback TEST host and no other host.
    const hosts = (await row.innerText()).match(/[a-z][a-z0-9+.-]*:\/\/[^\s/]+/gi) ?? [];
    expect(hosts.length, `${role} row names its host`).toBeGreaterThan(0);
    for (const named of hosts) expect(new URL(named).hostname, `${role} row names ${named}`).toBe('127.0.0.1');
  }
});

// The one clause the stack cannot give: the deployment's own apex, app and join hosts, over HTTPS, each serving its build.
// They are private behind a sign-in, and each publishes to anyone only what this check reads: its build descriptor, and
// on the join host one api probe. So the check runs on every run with no secret, red by name (BLOCKED deployed_hosts)
// until the hosts serve their builds; in this mode it refuses a TEST apex, so only the real apex can turn it green.
/** The hosts the owner named for the deployment. */
const DEPLOYED_HOSTS = { apex: 'https://intafaced.com', app: 'https://beta.intafaced.com', join: 'https://join.intafaced.com' };
test(`${J} #5 the deployed apex, app and join hosts are served (BLOCKED until a deployment names the hosts)`, () => {
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'host-dispatch-')), 'host-dispatch.json');
  const deployed = run('apps/customer/deployment/host-dispatch.mjs', ['--out', out], {
    INTAFACED_APEX_HOST: DEPLOYED_HOSTS.apex,
    INTAFACED_APP_HOST: DEPLOYED_HOSTS.app,
    INTAFACED_JOIN_HOST: DEPLOYED_HOSTS.join,
  });
  const receipt = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;
  // Red only for this clause: a refused host is the check's own typed refusal (a dark host, the wrong build, each with
  // its detail), never a crash.
  for (const h of (receipt?.hosts ?? []).filter((x) => x.result !== 'served')) expect(h.result).toMatch(/^host\.[a-z_]+$/);
  expect(
    deployed.status === 0 && receipt?.status === 'served' && receipt.test === undefined,
    `BLOCKED deployed_hosts: until a deployment names the hosts and serves them, the deployment check refuses:\n${deployed.out}`,
  ).toBe(true);
  expect(receipt.hosts.map((host) => [host.role, host.host, host.result])).toEqual([
    ['apex', DEPLOYED_HOSTS.apex, 'served'],
    ['app', DEPLOYED_HOSTS.app, 'served'],
    ['join', DEPLOYED_HOSTS.join, 'served'],
  ]);
  // The right builds, byte for byte: the apex serves its agreed descriptor (APEX_DESCRIPTOR, built outside this repository),
  // and the app and join hosts serve this repository's own Customer and invitation descriptors.
  const buildIds = Object.fromEntries(receipt.hosts.map((host) => [host.role, host.buildId]));
  expect(buildIds.apex).toBe(buildIdOf(JSON.stringify(APEX_DESCRIPTOR)));
  expect(buildIds.app).toBe(buildIdOf(readFileSync(path.join(ROOT, 'apps', 'customer', 'public', 'customer-deployment.json'))));
  expect(buildIds.join).toBe(buildIdOf(readFileSync(path.join(ROOT, 'apps', 'invitation', 'public', 'invitation-deployment.json'))));
});
