// World: none
import { createHash } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { founderDoor } from './founder-door.mjs';
import { EDGE, ORIGIN, api, journeyState } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';

// J-academy-05, in the running app (docs/roadmap/journeys.json): earn a certificate for a course and share it. One test
// per step, titled "J-academy-05 #<n>", run in order. The course is the published Foundations path and its certificate is
// the one svc-academy publishes for it. Two TEST learners finish it: one while staff hold certificates for a short delay,
// one with no delay. Staff rules go through Academy's own admin door with the stack's TEST founders, as an operator would,
// and the issue rule goes back to manual at the end.
const J = 'J-academy-05';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const COURSE = 'foundations';
const CERT = 'foundations-v1';
/** The stack's TEST delay and issue sweep (tooling/scripts/local-stack-services/academy.mjs): one minute, swept every 5 s. */
const DELAY_MINUTES = 1;
/** Partners a share menu could name; with no share targets set the sheet names none of them. */
const PARTNERS = /linkedin|facebook|twitter|instagram|whatsapp|telegram|reddit|credly|badgr|accredible/i;

test.describe.configure({ mode: 'default' });

function state(...keys) {
  const s = run.read();
  for (const k of keys) if (!s[k]) throw new Error(`${J}: an earlier step left no ${k}, so this step has nothing to act on`);
  return s;
}

const trpc = (procedure, input) =>
  `/api/academy/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;

/** A read through the customer's own API with the learner's session. */
async function read(who, procedure, input) {
  const res = await (await api(who)).get(trpc(procedure, input));
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

const myCerts = async (who) => (await read(who, 'myCerts', { limit: 50 })).filter((row) => row.certId === CERT);
const required = async (who) => (await read(who, 'certDefinitions')).find((row) => row.id === CERT).requiredItemSlugs;

/** Staff act through Academy's admin door with the stack's TEST founders, the same door the ops desk uses. */
const founders = founderDoor();
async function staff(procedure, input) {
  const { ctx, token } = await founders();
  const res = await ctx.edge.mutate('academy', procedure, input, token);
  expect(res.status, res.text.slice(0, 300)).toBe(200);
  return res;
}
/** A date as the app shows it in English on the stack's UTC browser: the day and short month, the year only outside this one. */
const day = (iso) => {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return part.year === String(new Date().getUTCFullYear()) ? `${part.day} ${part.month}` : `${part.day} ${part.month} ${part.year}`;
};
const setIssueRule = (mode, delayMinutes = null) =>
  staff('admin.setCertIssueRule', { certId: CERT, mode, delayMinutes, reason: `TEST ${J}: issue rule ${mode}` });

/**
 * XP awarded through svc-identity's one award door (`rank.awardXp`, service-signed), as the modules that earn XP call it.
 * A TEST stand-in for activity elsewhere: one key per person and purpose, so a retry awards nothing more.
 */
async function awardXp(userId, xpDelta, purpose) {
  const { ctx } = await founders();
  const raw = JSON.stringify({
    userId,
    sourceModule: 'local-test-stack',
    action: 'test.xp_elsewhere',
    xpDelta,
    idempotencyKey: `${J}:xp-elsewhere:${userId}:${purpose}`,
  });
  const res = await fetch(`${ctx.url('identity')}/trpc/rank.awardXp`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
    },
    body: raw,
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => null);
  expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

/** Founder A proposes, founder B approves, then A revokes: the two-founder rule for a revoke. */
async function revoke(publicId) {
  const { gates, ctx, sessions, token } = await founders();
  const reason = `TEST ${J}: revoked to show the verify page`;
  const action = 'academy.cert.revoke';
  const payloadHash = `sha256:${createHash('sha256')
    .update(JSON.stringify({ actionType: action, publicId, reason }))
    .digest('hex')}`;
  const approval = await gates.twoPerson(ctx, sessions, {
    actionType: action,
    targetService: 'svc-academy',
    targetId: action,
    expectedVersion: '1',
    payloadHash,
    policyVersion: gates.MARKERS.policyVersion,
  });
  const res = await ctx.edge.mutate('academy', 'admin.revokeCert', { publicId, reason, ...approval }, token);
  expect(res.status, res.text.slice(0, 300)).toBe(200);
}

/** A verified TEST learner, signed in, enrolled on the course from its page, with every required item but the last done. */
async function learnerUpToLast(page, prefix) {
  const who = await signUp(page, prefix);
  await verify(page, who);
  await signIn(page, who);
  await page.goto(`/academy/learning/course/${COURSE}`);
  await page.locator('[data-academy-enrol]').getByRole('button', { name: 'Enrol now', exact: true }).click();
  await expect(page.getByText(/^You are enrolled on the Free track since /)).toBeVisible();
  const items = await required(who);
  const session = await api(who);
  for (const itemSlug of items.slice(0, -1)) {
    const done = await session.post(trpc('markCurriculumComplete'), { itemSlug });
    expect(done.status, JSON.stringify(done.body).slice(0, 300)).toBe(200);
  }
  return { who, last: items.at(-1) };
}

/** Completes the open item from its page, pressed twice, and shows the course complete in the outline. */
async function completeLast(page, last) {
  await page.goto(`/academy/${last}`);
  const control = page.locator(`[data-item-completion="${last}"]`);
  await control.getByRole('button', { name: 'Complete and continue', exact: true }).dblclick();
  const outline = page.locator(`[data-academy-outline="${COURSE}"]`);
  await expect(outline.locator(`[data-outline-item="${last}"]`)).toHaveAttribute('data-outline-state', 'completed');
  await expect(outline.getByTestId('course-complete')).toHaveText('Course complete: every item is recorded.');
}

const certCard = (page, id = CERT) => page.locator(`[data-certificate="${id}"]`);

test(`${J} #1 the last required item completes the course; with a delay rule the certificate waits, with none it is issued once`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // Staff hold Foundations certificates for a TEST delay: the first learner finishes and has no certificate yet.
  await setIssueRule('delayed', DELAY_MINUTES);
  const waiting = await learnerUpToLast(page, 'ja5w');
  await completeLast(page, waiting.last);
  expect(await myCerts(waiting.who)).toHaveLength(0);
  await page.goto('/academy/certificates');
  await expect(certCard(page)).toHaveAttribute('data-state', 'issuing');
  await expect(certCard(page).getByTestId('certificate-issue')).toContainText(/^Issued automatically on .+, after the 1-minute wait\.$/);
  // The step's picture: the finished course's certificate waiting out the delay rule, not issued yet.
  await stepPicture(page);

  // No delay: the second learner finishes, presses Complete twice, and holds exactly one certificate at once.
  await setIssueRule('automatic');
  const context = await browser.newContext({ baseURL: ORIGIN });
  const second = await context.newPage();
  const earner = await learnerUpToLast(second, 'ja5');
  const session = await api(earner.who);
  // A TEST stand-in for the XP this learner earned elsewhere: it brings them to exactly the certificate's published XP
  // short of their next rank, so step #5 can see the certificate raise the rank.
  const foundationsXp = (await read(earner.who, 'certXpPlane')).policies.find((row) => row.certId === CERT)?.xpDelta;
  expect(foundationsXp, 'the owner published an XP value for the Foundations certificate').toBeGreaterThan(0);
  const fresh = (await session.get('/api/identity/trpc/rank.get')).body.result.data;
  expect(fresh.nextRankAt, JSON.stringify(fresh)).not.toBeNull();
  const topUp = Number(fresh.nextRankAt) - foundationsXp;
  expect(topUp, JSON.stringify({ fresh, foundationsXp })).toBeGreaterThan(0);
  await awardXp(fresh.userId, topUp, `${fresh.rank}`);
  const rankBefore = (await session.get('/api/identity/trpc/rank.get')).body.result.data;
  expect(rankBefore.rank).toBe(fresh.rank);
  expect(rankBefore.nextRankAt).toBe(String(foundationsXp));
  run.reset({
    waiting: waiting.who,
    earner: earner.who,
    xpBefore: rankBefore.xp,
    // Step #5 compares the rank ladder and the perks after the certificate with these, read before it was issued.
    rankBefore,
    perksBefore: (await session.get('/api/identity/trpc/rank.perks')).body.result.data,
    balancesBefore: await session.balances(),
  });
  await completeLast(second, earner.last);
  const issued = await myCerts(earner.who);
  expect(issued).toHaveLength(1);
  run.write({ code: issued[0].publicId, issuedAt: issued[0].grantedAt });
  await second.goto('/academy/certificates');
  await expect(certCard(second)).toHaveAttribute('data-state', 'earned');
  await context.close();

  // The delay passes and the sweep issues the first learner's certificate, once.
  await expect
    .poll(async () => (await myCerts(waiting.who)).length, { timeout: (DELAY_MINUTES * 60 + 60) * 1000, intervals: [5000] })
    .toBe(1);
  const held = await myCerts(waiting.who);
  run.write({ waitingCode: held[0].publicId });
  await page.reload();
  await expect(certCard(page)).toHaveAttribute('data-state', 'earned');
  expect(await myCerts(waiting.who)).toHaveLength(1);
});

test(`${J} #2 the Certificates tab lists my course and programme certificates, and a path with no published design says so`, async ({
  page,
  stepPicture,
}) => {
  const { earner } = state('earner');
  // Staff publish a programme of the one course this learner finished; the learner's programme read issues its certificate.
  const slug = `test-j05-${Date.now().toString(36)}`;
  const title = `TEST J-academy-05 programme ${slug.slice('test-j05-'.length)}`;
  await staff('admin.saveProgramme', {
    slug,
    title,
    summary: 'TEST Foundations only.',
    courseSlugs: [COURSE],
    expectedRevision: null,
    reason: `TEST ${J}: a programme of the course this learner finished`,
  });
  const mine = (await read(earner, 'programmes', { limit: 50, mine: true })).find((row) => row.slug === slug);
  expect(mine?.certificate.state, JSON.stringify(mine)).toBe('earned');
  await signIn(page, earner);
  await page.goto('/academy/certificates');
  const courses = page.locator('[data-certificates="courses"]');
  await expect(courses.getByRole('heading', { name: 'Course certificates' })).toBeVisible();
  await expect(certCard(page)).toHaveAttribute('data-state', 'earned');
  // Markets, Builder and Sovereign have no published certificate: each is still shown, with the typed refusal.
  for (const path of ['markets', 'builder', 'sovereign']) {
    const card = courses.locator(`[data-certificate-path="${path}"]`);
    await expect(card).toHaveAttribute('data-state', 'unpublished');
    await expect(card.locator('[data-code="academy.certificate_unpublished"]')).toHaveText(
      'This path has no published certificate design, so it issues no certificate.',
    );
  }
  const programmes = page.locator('[data-certificates="programmes"]');
  await expect(programmes.getByRole('heading', { name: 'Programme certificates' })).toBeVisible();
  // The programme certificate this learner holds is listed with its title, date and serial, and links to its check page.
  const card = programmes.locator(`[data-certificate="programme:${slug}"]`);
  await expect(card).toHaveAttribute('data-state', 'earned');
  await expect(card.getByRole('heading', { level: 4 })).toHaveText(title);
  await expect(card.getByRole('status')).toHaveText(`Programme certificate earned on ${day(mine.certificate.grantedAt)}.`);
  await expect(card.getByTestId('programme-certificate-serial')).toHaveText(`Serial number ${mine.certificate.publicId}`);
  await expect(card.getByRole('link', { name: 'Check this certificate', exact: true })).toHaveAttribute(
    'href',
    `/academy/certificates/verify/${mine.certificate.publicId}`,
  );
  await stepPicture(page);
});

test(`${J} #3 the certificate sheet shows its serial number and offers only Copy link and Print, naming no partner`, async ({
  page,
  context,
  stepPicture,
}) => {
  const { earner, code } = state('earner', 'code');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await signIn(page, earner);
  await page.goto('/academy/certificates');
  await certCard(page).getByRole('button', { name: 'View certificate', exact: true }).click();
  const sheet = page.locator(`[data-certificate-sheet="${CERT}"]`);
  await expect(sheet.getByTestId('certificate-serial')).toHaveText(`Serial number ${code}`);
  const share = sheet.getByTestId('certificate-share');
  await expect(share.getByRole('button')).toHaveText(['Copy link', 'Print']);
  await expect(sheet).not.toContainText(PARTNERS);

  await share.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect(share.getByRole('status')).toHaveText('Link copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${ORIGIN}/academy/certificates/verify/${code}`);

  await page.evaluate(() => {
    window.__printed = 0;
    window.print = () => {
      window.__printed += 1;
    };
  });
  await share.getByRole('button', { name: 'Print', exact: true }).click();
  expect(await page.evaluate(() => window.__printed)).toBe(1);
  // The step's picture: the sheet still open, its serial number and its two share controls.
  await stepPicture(page);
});

test(`${J} #4 the public verify page says valid with the issue date, revoked once revoked, and refuses reads past the rate limit`, async ({
  browser,
  stepPicture,
}) => {
  const { code, waitingCode, issuedAt } = state('code', 'waitingCode', 'issuedAt');
  // Signed out, as anyone the link was sent to.
  const context = await browser.newContext({ baseURL: ORIGIN, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`/academy/certificates/verify/${code}`);
  const answer = page.locator(`[data-certificate-verify="${code}"]`);
  await expect(answer.getByTestId('verify-status')).toHaveText('Valid');
  await expect(answer).toContainText('Foundations');
  // The issue date is the day the certificate was stored as issued.
  await expect(answer.getByTestId('verify-issued')).toHaveText(day(issuedAt));
  // The step's picture: the public verify page saying Valid with its issue date. This test's pages are its own signed-out
  // context, so no end picture is taken for it.
  await stepPicture(page);

  // Staff revoke the other learner's certificate (two founders); its verify page now says revoked.
  await revoke(waitingCode);
  await page.goto(`/academy/certificates/verify/${waitingCode}`);
  await expect(page.locator(`[data-certificate-verify="${waitingCode}"]`).getByTestId('verify-status')).toHaveText('Revoked');

  // Reads past the owner's rate limit are refused with the typed rate error, and the page says so.
  let limited = null;
  for (let n = 0; n < 60 && !limited; n += 1) {
    const res = await fetch(`${EDGE}${trpc('certVerify', { publicId: code })}`, { headers: { origin: ORIGIN } });
    const body = await res.json();
    if (res.status !== 200) limited = body;
  }
  expect(JSON.stringify(limited)).toContain('academy.verify_rate_limited');
  await page.goto(`/academy/certificates/verify/${code}`);
  const refusal = page.locator('[data-code="academy.verify_rate_limited"]');
  await expect(refusal).toBeVisible();
  await context.close();
});

test(`${J} #5 after the certificate my rank shows the XP the owner published for it; no perk is invented and no balance moved`, async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { earner, xpBefore, rankBefore, balancesBefore } = state('earner', 'rankBefore', 'balancesBefore');
  await signIn(page, earner);
  const session = await api(earner);
  const rankNow = async () => (await session.get('/api/identity/trpc/rank.get')).body.result.data;
  const perksNow = async () => (await session.get('/api/identity/trpc/rank.perks')).body.result.data;
  // Both outcomes happen here. The owner published an XP value for the Foundations certificate this learner earned in #1;
  // a programme certificate has none published, and this step issues one below.
  const plane = await read(earner, 'certXpPlane');
  expect(plane.emitEnabled, JSON.stringify(plane)).toBe(true);
  const policy = plane.policies.find((row) => row.certId === CERT);
  expect(policy, JSON.stringify(plane.policies)).toBeDefined();
  expect(policy.xpDelta).toBeGreaterThan(0);

  // With a published value: the rank ladder got exactly that much XP, lifetime and season.
  await expect.poll(async () => BigInt((await rankNow()).xp) - BigInt(xpBefore), { timeout: 30_000 }).toBe(BigInt(policy.xpDelta));
  const rank = await rankNow();
  expect(BigInt(rank.seasonXp) - BigInt(rankBefore.seasonXp)).toBe(BigInt(policy.xpDelta));
  const perks = await perksNow();
  // #1 left this learner exactly the certificate's XP short of the next rank, so the certificate raised the rank by one.
  expect(rankBefore.nextRankAt).toBe(String(policy.xpDelta));
  expect(rank.rank).toBe(rankBefore.rank + 1);
  // No perk is invented: the raised rank holds exactly the perks identity gives that rank to a TEST person who reached it
  // with XP from elsewhere and no certificate at all.
  const context = await browser.newContext({ baseURL: ORIGIN });
  const other = await context.newPage();
  const control = await signUp(other, 'ja5c');
  await verify(other, control);
  await signIn(other, control);
  const controlSession = await api(control);
  const controlRank = async () => (await controlSession.get('/api/identity/trpc/rank.get')).body.result.data;
  for (let climbed = await controlRank(); climbed.rank < rank.rank; climbed = await controlRank()) {
    expect(climbed.nextRankAt, JSON.stringify(climbed)).not.toBeNull();
    await awardXp(climbed.userId, Number(climbed.nextRankAt), `control-${climbed.rank}`);
  }
  expect((await controlRank()).rank).toBe(rank.rank);
  expect(perks).toEqual((await controlSession.get('/api/identity/trpc/rank.perks')).body.result.data);
  await context.close();

  await page.goto('/academy/certificates');
  await certCard(page).getByRole('button', { name: 'View certificate', exact: true }).click();
  const xp = page.locator(`[data-certificate-sheet="${CERT}"]`).getByTestId('certificate-xp');
  await expect(xp.getByTestId('certificate-xp-text')).toHaveText(
    `This certificate is worth ${policy.xpDelta} XP on your rank. Perks come with your rank, not with the certificate.`,
  );
  await xp.getByRole('link', { name: 'See your rank', exact: true }).click();
  await expect(page).toHaveURL(/\/uc\/account$/);
  // The rank page shows the rank and lifetime XP the ladder holds now, and the fee perk the identity service reads for it.
  const panel = page.getByTestId('rank-perks');
  const lifetime = panel.locator('dt', { hasText: 'Lifetime XP' }).locator('xpath=following-sibling::dd[1]');
  const fee = panel.getByTestId('rank-perks__rows').locator('dt').first().locator('xpath=following-sibling::dd[1]');
  const whole = (n) => new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(BigInt(n));
  await expect(panel.getByTestId('rank-perks__number')).toHaveText(`Rank ${rank.rank}`);
  await expect(lifetime).toHaveText(whole(rank.xp));
  await expect(fee).toHaveText(`${perks.feeDiscountBps / 100}%`);

  // With no published value: staff publish a programme of the course this learner finished, and the learner's programme
  // read issues its certificate. No XP value is published for it, so it gives no XP and no perk.
  const slug = `test-j05x-${Date.now().toString(36)}`;
  const certId = `programme:${slug}`;
  await staff('admin.saveProgramme', {
    slug,
    title: `TEST J-academy-05 no-XP programme ${slug.slice('test-j05x-'.length)}`,
    summary: 'TEST Foundations only, with no XP value published.',
    courseSlugs: [COURSE],
    expectedRevision: null,
    reason: `TEST ${J}: a certificate with no XP value published`,
  });
  expect((await read(earner, 'certXpPlane')).policies.find((row) => row.certId === certId)).toBeUndefined();
  const mine = (await read(earner, 'programmes', { limit: 50, mine: true })).find((row) => row.slug === slug);
  expect(mine?.certificate.state, JSON.stringify(mine)).toBe('earned');
  // Give any XP event time to land before reading the ladder: it must not have moved at all.
  await page.waitForTimeout(5_000);
  const after = await rankNow();
  expect(after.xp).toBe(rank.xp);
  expect(after.seasonXp).toBe(rank.seasonXp);
  expect(after.rank).toBe(rank.rank);
  expect(after.nextRankAt).toBe(rank.nextRankAt);
  expect(await perksNow()).toEqual(perks);
  await page.reload();
  await expect(panel.getByTestId('rank-perks__number')).toHaveText(`Rank ${rank.rank}`);
  await expect(lifetime).toHaveText(whole(rank.xp));
  await expect(fee).toHaveText(`${perks.feeDiscountBps / 100}%`);

  // A certificate never posts to the ledger: neither certificate moved a balance.
  expect(await session.balances()).toEqual(balancesBefore);
  // Put the issue rule back as it was before this journey.
  await setIssueRule('manual');
});
