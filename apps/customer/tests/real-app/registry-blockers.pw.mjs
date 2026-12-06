// World: none
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { matchPath } from '../../src/app/path-match.ts';
import { features } from '../../src/app/feature-registry.ts';
import { journeyState } from './stack.mjs';
import { publishedNotices } from './notices.mjs';

// The blocked-room sweep: every feature-registry row that is not live is opened in the running app, signed in as a
// verified TEST account. Blocked means reachable and not yet proven live (AGENTS.md), so each of its rooms must render
// as itself, and a row whose reason is a real blocker must name it on screen, in the words below. A blocked row with no
// entry here fails, so a new blocked room cannot go silent. One test per row, titled "registry blocker: <row id>".
//
// Each entry is one of:
// - { at, shows }: the room at `at`, one of the row's own routes, shows `shows`, the sentence that names its blocker.
// - { proof }: the reason is proof state only (no journey proves the room yet); the room renders and needs no blocker line.
// - { silent }: the room names no blocker where the person sees it. The test fails by name until the room says it.
// - { noRoute }: the row has no route of its own (a switch or a section).
// - { at, shows, feed }: a public feed that other journeys write to on the shared stack. The row reads what the service
//   publishes first: with nothing published the room shows `shows`, its empty statement, exactly; with notices published
//   it shows each one's own card and not the empty statement.
const SWEEP = {
  deposit: { at: '/uc/recharge', shows: 'Needs a payment partner, which is not connected.' },
  withdraw: { at: '/uc/withdraw', shows: 'no custody signer is set up' },
  // The room names scheduling off ("Automated investing is disabled", "Conversion is not connected") only while the bank's
  // auto-invest policy reports it; this TEST stack switches it on, so the room opens its form.
  'repeat-buy': { proof: 'the room names scheduling off only while the bank policy reports it off, and the TEST stack turns it on' },
  'bank-recovery-claim': { proof: 'its reason is that its journey does not yet prove the claim' },
  'bank-direct-debits': { at: '/bank/direct-debits', shows: 'not a scheme, not a creditor anyone knows' },
  'bank-rules': { at: '/bank/rules', shows: 'Not connected in this build, so nothing is sent here.' },
  'bank-loan-apply': { at: '/bank/loans/apply', shows: 'The bank has published no rate tiers and no fixed terms' },
  'bank-loan-detail': {
    proof: 'a loan detail names its unset payoff fee only for an open loan, and none can be opened (bank-loan-apply, bank-loans)',
  },
  'bank-statements': { at: '/bank/statements', shows: 'Unavailable: this build cannot read a balance as it stood on a past day.' },
  // The TEST payroll stand-in and the TEST currency list are on this stack; J-bank-30 #1 restarts bank with the list blank
  // and sees Salary refuse bank.account_details_currencies_unset.
  'bank-salary': {
    proof: 'its blockers are the payroll network and owner values, which the TEST stack stands in for; J-bank-30 #1 sees the blank refusal',
  },
  // The TEST partner and the TEST owner values (tooling/profiles/test-owner-values/bank.json) stand in for both.
  'bank-account': { proof: 'its blockers are the partner bank and owner values, which the TEST stack stands in for' },
  'bank-limits': { at: '/bank/limits', shows: 'Account fees: not set. The bank has published no account fee table' },
  'bank-calendar': { at: '/bank/calendar', shows: 'no bill payment partner is connected' },
  'bank-loans': { at: '/bank/loans', shows: 'The bank has published no rate tiers and no fixed terms' },
  'bank-cards': { at: '/bank/cards', shows: 'no live card issuer is connected' },
  'bank-card-order': { at: '/bank/cards/new', shows: 'Simulation record: no card issuer is connected' },
  'bank-ramps': { at: '/bank/ramps', shows: 'No payment provider is connected.' },
  'bank-analytics': { proof: 'its reason is that no journey proves the room' },
  'bank-business': { at: '/bank/business', shows: 'Accounts for a registered company need business verification' },
  'bank-credit-previews': { at: '/bank/loans/overdraft', shows: 'needs a licence we do not hold' },
  'margin-futures-options': { at: '/trade/options', shows: 'The rule for which asset settles an option is not published.' },
  copy: {
    proof:
      'the desk closes, naming its blank owner value, only while the service reports it blank; the TEST stack sets both, and J-copy-bots-otc-01 #5 restarts trade with the country list blank and sees "Copy desk closed"',
  },
  'execution-quote': { proof: 'its reason is that it is not a first-release customer path' },
  'simulated-markets': { noRoute: true },
  // Bill pay runs on the stack's TEST billers and Request lists requests from its service, so neither names a blocker
  // here; Send globally runs on the TEST cross-border stand-in and says so beside every figure (J-bank-05 #1).
  'request-bills-global': { at: '/pay/global', shows: 'TEST mode: Nobody receives the money' },
  'pay-request-detail': { at: '/pay/request/TEST-not-a-record', shows: 'The request service is not connected' },
  'pay-scheduled-preferences': { at: '/pay/scheduled', shows: 'No service stores a payment for a later date' },
  'pay-contacts': { at: '/pay/contacts', shows: 'Saved contacts, groups and pools are not stored by any service.' },
  'pay-payment-detail': { at: '/pay/history/TEST-not-a-record', shows: 'Reporting a payment and getting it back are not connected.' },
  'pay-claim': { at: '/pay/claim/TEST-not-a-record', shows: 'Sending to someone without an account is not connected' },
  'pay-cases': { at: '/pay/cases', shows: 'The case desk is not connected' },
  'pay-terms': { at: '/pay/send/limits', shows: 'No limits are published, so none is shown.' },
  'pay-scan': { at: '/pay/scan', shows: 'A payment code or link from this app opens Send' },
  'pay-bill-detail': { at: '/pay/bills/invoices/TEST-not-a-record', shows: 'there is no biller network behind INTAFACED' },
  'oauth-apps': {
    proof:
      'a bare /oauth/authorize names the missing request fields; a well-formed request is refused with oauth.lifetime_unset while the lifetimes are blank (svc-identity oauth.pg.test.ts), and the page shows that refusal in words',
  },
  'trade-news-calendar': { at: '/trade/news', shows: 'News needs a news data feed.' },
  p2p: { at: '/p2p/methods', shows: 'No instrument encryption provider protects saved payment details in this build.' },
  // Status components and support hours are set by other journeys on the shared stack; no journey publishes a rulebook.
  'owner-blank-pages': { at: '/rulebook', shows: 'The venue has not published its rules, so none are shown here.' },
  'more-rooms': { proof: 'its reason is that it is not a first-release customer path' },
  quant: { proof: 'its reason is that it is not a first-release customer path' },
  // This TEST stack runs the pool; the beta's launch-desk profile does not (tooling/scripts/local-stack-profile.mjs).
  mining: { proof: 'its reason is that the beta, where it is hidden, does not run the mining pool service' },
  'promotions-dividends': { proof: 'its reason is that the room is not redesigned' },
  'strategy-subaccounts': { noRoute: true },
  'public-extras': { at: '/lab', shows: 'No Lab entry is published' },
  'chain-protocol': { at: '/chain', shows: 'INTACHAIN: not launched. Blocked: no INTACHAIN chain service or validator set is running.' },
};

const run = journeyState(`registry-blockers-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const blocked = features.filter((feature) => feature.status === 'blocked');
/** A route the row owns, with a TEST stand-in for each parameter; a trailing `*` names a family, not a page. */
const routes = (feature) =>
  feature.paths
    .filter((path) => !path.endsWith('*'))
    .map((path) =>
      path
        .replace(/:asset\b/g, 'BTC')
        // A well-formed id that names no record: rooms that route only a uuid show their honest not-found state.
        .replace(/:(agentId|runId)\b/g, '00000000-0000-4000-8000-000000000000')
        .replace(/:campaignId\b/g, 'cmp_TEST-not-a-record')
        .replace(/:[A-Za-z]+/g, 'TEST-not-a-record'),
    );

test.describe.configure({ mode: 'default' });

test('registry blocker sweep starts: a verified TEST account', async ({ page }) => {
  test.setTimeout(180_000);
  // Nothing from an earlier run is read as this run's, even when this start fails.
  run.reset({});
  const who = await signUp(page, 'rbs');
  await verify(page, who);
  run.reset({ who });
});

test('every blocked registry row has a sweep entry, and every entry is a blocked row', () => {
  expect(blocked.map((feature) => feature.id).sort()).toEqual(Object.keys(SWEEP).sort());
  for (const feature of blocked) {
    const at = SWEEP[feature.id]?.at;
    if (at) expect(routes(feature), `${feature.id} checks its blocker at its own route`).toContain(at);
  }
});

for (const feature of blocked) {
  test(`registry blocker: ${feature.id}`, async ({ page }) => {
    const entry = SWEEP[feature.id];
    test.setTimeout(30_000 + 8_000 * routes(feature).length + (entry?.feed ? 60_000 : 0));
    if (!entry) throw new Error(`${feature.id} is blocked and has no sweep entry: add what its room shows to registry-blockers.pw.mjs`);
    if (entry.noRoute) {
      expect(routes(feature), `${feature.id} is marked as having no route`).toEqual([]);
      return;
    }
    const { who } = run.read();
    if (!who) throw new Error('the sweep start left no account, so no room can be opened');
    // Each row signs in on its own: identity rotates the refresh token, so one saved session cannot serve every room.
    await signIn(page, who);
    // Blocked is reachable: every route of the row opens a room of the row (an old address may land on its new one).
    const ownsPath = (pathname) => feature.paths.some((pattern) => pattern === pathname || matchPath(pattern, pathname) !== undefined);
    for (const path of routes(feature)) {
      await page.goto(path);
      await expect(page.locator('main h1, h1').first(), path).toBeVisible();
      expect(ownsPath(new URL(page.url()).pathname), `${path} landed on ${page.url()}`).toBe(true);
      await expect(page.locator('main h1, h1').first(), path).not.toHaveText(/page not found/i);
      await expect(page.getByText('This destination has no customer route'), path).toHaveCount(0);
    }
    if (entry.silent)
      throw new Error(`${feature.id}: its room names no blocker where the person sees it: ${entry.silent} (reason: ${feature.reason})`);
    if (entry.proof) return;
    if (entry.feed === 'notices') {
      // The service's published list and the room agree: read the list, open the room, check it. A notice published or
      // drained between the two reads differently, so the pair is taken again until they agree, within the time box.
      await expect(async () => {
        const rows = (await publishedNotices()).filter((notice) => notice.kind !== 'changelog');
        await page.goto(entry.at);
        if (rows.length === 0) {
          await expect(page.getByText(entry.shows, { exact: true }).first(), `${feature.id} at ${entry.at}, none published`).toBeVisible({
            timeout: 10_000,
          });
          return;
        }
        for (const notice of rows)
          await expect(page.getByTestId(`notice-${notice.id}`), `${feature.id}: published notice ${notice.id}`).toBeVisible({
            timeout: 10_000,
          });
        await expect(page.getByText(entry.shows), `${feature.id}: no empty statement beside ${rows.length} published`).toHaveCount(0);
      }).toPass({ timeout: 60_000 });
      return;
    }
    if (new URL(page.url()).pathname !== entry.at) await page.goto(entry.at);
    await expect(page.getByText(entry.shows, { exact: false }).first(), `${feature.id} at ${entry.at}`).toBeVisible();
  });
}
