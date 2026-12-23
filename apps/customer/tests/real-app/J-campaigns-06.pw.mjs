// World: gates
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { aboutYou, reachAboutYou, readHandle, sheet } from './way-in.mjs';
import { actedAs, api, journeyState, signOutBrowser } from './stack.mjs';

// J-campaigns-06, in the running app (docs/roadmap/journeys.json): I watch my invitees qualify and get paid. One test per
// step, titled "J-campaigns-06 #<n>", run in order. The referral programme is this run's TEST referral campaign, made by
// the stack's two LOCAL TEST founders through svc-campaigns' operator doors (A creates and asks, B approves, A activates),
// double sided, with TEST criteria (full verification, a TEST USDT crypto deposit of at least 20 and spot trades worth at
// least 0.01 TEST USDT, inside a week of the attach) and TEST rewards. The referrer is a verified TEST account; the friend
// signs up from the referrer's invitation link in a browser of their own, which attaches them (identity.referral.created).
// #1 is walked here. That an invitee qualifies once, also when an event repeats, is held by svc-campaigns'
// referral-rewards.pg.test.ts. That a move into the friend's own venue account is no deposit is walked nowhere.
// #3 to #8 (rewards, rebate share, commissions, tiers and caps, a frozen beneficiary, the statement) are added in full by
// the slices that build them (CM-referral-03, CM-referral-04).
const J = 'J-campaigns-06';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const REFERRER_REWARD = '0.01';
const REFEREE_REWARD = '0.005';

test.describe.configure({ mode: 'default' });

let gates;
let ctx;
let pair;
async function operators() {
  gates ??= await import('../../../../tooling/scripts/local-test-gates.mjs');
  ctx ??= await gates.makeContext({ log: () => {} });
  pair ??= await gates.approverSessions(ctx);
  return { ctx, pair };
}

const data = (res, what) => {
  const row = res.json?.result?.data;
  if (!row) throw new Error(`${what} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return row;
};

/** This run's TEST referral programme, live now and the one started last, so every attach from here on is under it. */
async function liveProgramme(name) {
  const { ctx, pair } = await operators();
  const a = await pair.a.campaignsOpsToken();
  const b = await pair.b.campaignsOpsToken();
  const definition = {
    name,
    type: 'referral',
    rules: `TEST rules for ${name}: bring a friend who verifies, deposits and trades within a week. Rewards are TEST USDT.`,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    participation: { exclusions: [], regionScope: 'platform' },
    budget: { asset: 'USDT', limit: '1' },
    limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
    referral: {
      sides: 'double',
      criteria: { verification: 'full', asset: 'USDT', depositMin: '20', tradeVolumeMin: '0.01', windowSeconds: 7 * 86_400 },
      rewards: { referrer: { asset: 'USDT', amount: REFERRER_REWARD }, referee: { asset: 'USDT', amount: REFEREE_REWARD } },
    },
  };
  const made = data(await ctx.edge.mutate('campaigns', 'ops.campaigns.create', definition, a), 'ops.campaigns.create');
  data(await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'submit', revision: 1 }, a), 'submit');
  data(await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'approve', revision: 1 }, b), 'approve');
  const live = data(
    await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'activate', revision: 1 }, a),
    'activate',
  );
  expect(live.state).toBe('active');
  return live;
}

/** The referrer's own invitee list, as svc-campaigns answers their session. */
async function inviteesOf(who) {
  const res = await (await api(who)).get(`/api/campaigns/trpc/referral.invitees?input=${encodeURIComponent('{}')}`);
  if (!res.body?.result) throw new Error(`referral.invitees refused (${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result.data;
}

/** Waits until the bus has carried an event to svc-campaigns: steps tick from events, never from this test. */
async function waitForInvitee(who, check, timeout = 60_000) {
  await expect.poll(async () => check((await inviteesOf(who)).invitees[0] ?? null), { timeout }).toBe(true);
}

/** The referrer's invitation link, made on /uc/promotion/mycards as a person makes it; returns its token. */
async function invitationToken(page) {
  await page.goto('/uc/promotion/mycards');
  await page.getByRole('button', { name: 'Review link request' }).click();
  await page.getByRole('button', { name: 'Get or create link' }).click();
  const field = page.getByLabel('Invitation link · private');
  await expect(field).toHaveValue(/\/invite\?token=[0-9a-f-]{36}$/);
  return new URL(await field.inputValue()).searchParams.get('token');
}

/** The friend signs up from the invitation's own "Create account" link (the sheet: email, code, "About you"). */
async function signUpFromInvitation(page, token) {
  const handle = `jc6f${Date.now().toString(36)}`;
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
  actedAs(who);
  await page.goto(`/invite?token=${token}`);
  await reachAboutYou(page, who, { open: () => page.getByRole('link', { name: 'Create account' }).click() });
  await aboutYou(page, who);
  await expect(page.getByRole('dialog', { name: 'Your wallet' })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Close' }).first().click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(`/invite?token=${token}`);
  await readHandle(who);
  return who;
}

/** The invitee list on the referrer's promotion records page, once read. */
async function openInvitees(page) {
  await page.goto('/uc/promotion/mypromotion');
  const list = page.getByTestId('referral-invitees');
  await expect(list).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  return list;
}

const stepCell = (row, step) => row.getByTestId(`invitee-step-${step}`);

test(`${J} #1 opens /uc/promotion/mypromotion: the invitee list with each invitee's progress (verified, deposited, traded) and no private invitee detail`, async ({
  browser,
}) => {
  test.setTimeout(300_000);
  run.reset({});
  const programme = await liveProgramme(`TEST referral ${tag}`);
  const page = await (await browser.newContext()).newPage();
  const referrer = await signUp(page, 'jc6r');
  await verify(page, referrer);
  await signIn(page, referrer);

  // Before anyone joins: the list's honest empty state, with no invented row.
  const empty = await openInvitees(page);
  await expect(empty.getByTestId('referral-invitees-empty')).toContainText('No invitees yet');
  await expect(empty.getByTestId('referral-invitee')).toHaveCount(0);

  const token = await invitationToken(page);
  const friendPage = await (await browser.newContext()).newPage();
  const friend = await signUpFromInvitation(friendPage, token);
  const friendId = (await api(friend)).userId;
  await waitForInvitee(referrer, (row) => row?.state === 'in_progress');

  const list = await openInvitees(page);
  const row = list.getByTestId('referral-invitee');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-state', 'in_progress');
  await expect(row).toContainText('Invitee 1');
  await expect(row.getByTestId('invitee-state')).toHaveText('In progress');
  for (const step of ['verified', 'deposited', 'traded']) {
    await expect(stepCell(row, step)).toHaveAttribute('data-done', 'false');
    await expect(stepCell(row, step)).toHaveText('Not done');
  }
  await expect(list.getByRole('columnheader')).toHaveText(['Invitee', 'Joined', 'Verified', 'Deposited', 'Traded', 'State']);
  await expect(row).toContainText(`Programme: ${programme.name}`);

  // No private invitee detail: not on the page, and not in what the service answers the referrer.
  for (const detail of [friend.handle, friend.email, friendId]) await expect(list).not.toContainText(detail);
  const answer = await inviteesOf(referrer);
  const text = JSON.stringify(answer);
  for (const detail of [friend.handle, friend.email, friendId, friendId.toLowerCase()]) expect(text).not.toContain(detail);
  expect(answer.total).toBe(1);
  expect(Object.keys(answer.invitees[0]).sort()).toEqual(
    ['attachedAt', 'place', 'programme', 'qualifiedAt', 'state', 'steps', 'windowClosesAt'].sort(),
  );
  // Another person's list does not show this invitee.
  expect((await inviteesOf(friend)).invitees).toEqual([]);
  await signOutBrowser(friendPage.context());
  run.write({ referrer, friend, friendId, programmeId: programme.id, token });
});
