// World: restart
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import {
  NOTICE_DRAIN_MINUTES,
  deskNotice,
  draftNotice,
  openNotices,
  publicNoticeCode,
  publishNotice,
  publishedNotices,
} from './notices.mjs';
import { ORIGIN, restartWith, tool } from './stack.mjs';
import { answerAfterNavigation, answersAfterNavigation } from './navigation.mjs';
import { DAY, utcDay } from './clock.mjs';

// J-home-ia-06, in the running app (docs/roadmap/journeys.json): I see announcements and maintenance on Home. Tests titled
// "J-home-ia-06 #<n>" prove a whole step. The stack's two TEST founders draft and publish through the notice board's own
// four-eyes door; every notice closes a few minutes after it opens, so a run leaves the board empty for the next one.
const J = 'J-home-ia-06';
const RUN = Date.now().toString(36);
// This run's own notices end inside the wait the next run gives them.
const WINDOW_MINUTES = NOTICE_DRAIN_MINUTES - 1;

// Serial: each step builds on the board the one before left. The two cases that restart a service (svc-notify down, then
// svc-ops with the strip count blank) are last, so a red there skips no step.
test.describe.configure({ mode: 'serial' });

let page;
let announcement;
let maintenance;
// A draft that stays a draft through the whole run, so "a draft never shows" is also checked beside live notices.
let kept;

/**
 * Home after both notice reads have answered, so "nothing drawn" is an answer and not a page still loading. Returns what
 * the two reads answered: { status, current }, each the tRPC reply's JSON; `current` is the strip's read of the latest
 * announcements (`notify.notices` of kind announcement, made once the owner's strip count is read from home.config).
 */
async function openHome() {
  // The last page is gone before the waits start. Left open, its own notice read could answer during the `goto` and be
  // matched here; the navigation then drops that response's body, so the read below finds no JSON (#7452: #1 failed
  // with a null answer in 0.7 s, or hung to the 90 s test timeout, in runs 42690470061 and 42767033940).
  await page.goto('about:blank');
  const [statusRes, currentRes] = await answersAfterNavigation(
    page,
    [
      (res) => res.url().includes('/notify.noticeStatus'),
      (res) => res.url().includes('/notify.notices') && res.url().includes('announcement'),
    ],
    () => page.goto('/home'),
  );
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeAttached();
  return { status: await answer(statusRes), current: await answer(currentRes) };
}

/** A read's answer: ok, and its JSON, or null when the body is not JSON (a proxy's error page while a service is down). */
async function answer(res) {
  let json = null;
  try {
    json = await res.json();
  } catch {
    // Not JSON: the caller's checks on ok and the code say what was wrong.
  }
  return { ok: res.ok(), json };
}

/** The one row the founders' desk holds for this draft, read back from svc-notify, not from the draft reply. */
async function deskRow(row) {
  const rows = await deskNotice(row);
  expect(rows, `${row.id} on the notice desk`).toHaveLength(1);
  return rows[0];
}

/** No notice row of any kind on the page: no banner (incident or maintenance) and no strip. */
async function expectNoNoticeRows() {
  await expect(page.getByTestId('home-notices')).toHaveCount(0);
  await expect(page.getByTestId('home-notice')).toHaveCount(0);
  // An incident banner is an alert; a maintenance banner and the announcement strip are status rows (Notices.tsx).
  await expect(page.getByRole('alert', { name: 'Incident' })).toHaveCount(0);
  for (const name of ['Maintenance', 'Announcement']) await expect(page.getByRole('status', { name })).toHaveCount(0);
}

/** Both of Home's notice reads answered ok: a failed read also draws nothing, so "nothing" must be an answer. */
function expectAnswered({ status, current }) {
  expect(status.ok, JSON.stringify(status.json)).toBe(true);
  expect(current.ok, JSON.stringify(current.json)).toBe(true);
}

/** svc-notify stopped for `run`, then started again whatever happened; a failed start never hides `run`'s own failure. */
async function withNotifyStopped(run) {
  tool('local-test-stack.mjs', 'stop', 'notify');
  let failure = null;
  try {
    await run();
  } catch (error) {
    failure = error;
  }
  try {
    tool('local-test-stack.mjs', 'start', '--only', 'notify');
  } catch (error) {
    // Both stay visible: the step's own failure, and a stack left with svc-notify down for the next journey.
    if (failure) throw new AggregateError([failure, error], `${failure.message}; and svc-notify did not start again: ${error.message}`);
    throw error;
  }
  if (failure) throw failure;
}

/** "Today, 05:00" or "23 Oct, 05:00", as Home words an end time in the browser's own zone (UTC here). */
const dayTime = (iso) => {
  const at = Date.parse(iso);
  const now = Date.now();
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(at);
  if (utcDay(at) === utcDay(now)) return `Today, ${time}`;
  if (utcDay(at) === utcDay(now - DAY)) return `Yesterday, ${time}`;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day} ${p.month}${p.year === String(new Date(now).getUTCFullYear()) ? '' : ` ${p.year}`}, ${time}`;
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout((NOTICE_DRAIN_MINUTES + 2) * 60_000);
  const context = await browser.newContext({ baseURL: ORIGIN, timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  await signUp(page, 'hmn');
  // An earlier run's notices close on their own; wait for the board to be empty rather than start on its leftovers.
  await expect
    .poll(
      async () => {
        const open = await openNotices();
        return open.incidents.length + open.maintenance.length + (open.announcement ? 1 : 0);
      },
      { timeout: NOTICE_DRAIN_MINUTES * 60_000, intervals: [5_000] },
    )
    .toBe(0);
});

test.afterAll(async () => {
  await page?.context().close();
});

test(`${J} #1 with nothing published, Home draws no strip and no banner`, async () => {
  const { status, current } = await openHome();
  // Both reads answered, and answered "nothing": the status read with no incident and no maintenance window, and the
  // announcements read with no open announcement. A refused read would also draw nothing.
  expect(status.ok, JSON.stringify(status.json)).toBe(true);
  expect(status.json.result.data).toMatchObject({ incidents: [], maintenance: [] });
  expect(current.ok, JSON.stringify(current.json)).toBe(true);
  // notify.notices also returns closed and scheduled announcements (a reused stack keeps earlier runs' ones); none is
  // open now, which is what Home's strip draws from.
  const now = Date.now();
  const open = current.json.result.data.filter(
    (row) =>
      row.kind === 'announcement' && !(row.startsAt && Date.parse(row.startsAt) > now) && !(row.endsAt && Date.parse(row.endsAt) <= now),
  );
  expect(open, JSON.stringify(current.json)).toEqual([]);
  await expectNoNoticeRows();
});

test(`${J} #4 a founder's draft never reaches the customer`, async () => {
  test.setTimeout(3 * 60_000);
  announcement = await draftNotice({
    kind: 'announcement',
    title: `TEST announcement ${RUN}`,
    body: 'TEST: a journey announcement on the local stack.',
    minutes: WINDOW_MINUTES,
    key: `${J}:${RUN}:announcement`,
  });
  maintenance = await draftNotice({
    kind: 'maintenance',
    title: `TEST maintenance ${RUN}`,
    body: 'TEST: a journey maintenance window on the local stack.',
    minutes: WINDOW_MINUTES,
    key: `${J}:${RUN}:maintenance`,
  });
  kept = await draftNotice({
    kind: 'announcement',
    title: `TEST kept draft ${RUN}`,
    body: 'TEST: a journey draft that is never published.',
    minutes: WINDOW_MINUTES,
    key: `${J}:${RUN}:kept`,
  });
  // svc-notify holds all three, as drafts: read back from the founders' desk, not from the draft reply.
  for (const row of [announcement, maintenance, kept]) expect((await deskRow(row)).status).toBe('draft');
  await expectDraftsHidden([announcement, maintenance, kept]);
});

/** The public reads and the customer's pages leave each draft out: the open board, the published list, the notice page. */
async function expectDraftsHidden(drafts) {
  const open = await openNotices();
  const openIds = [...open.incidents, ...open.maintenance, ...(open.announcement ? [open.announcement] : [])].map((n) => n.id);
  const publishedIds = (await publishedNotices()).map((n) => n.id);
  for (const row of drafts) {
    expect(openIds).not.toContain(row.id);
    expect(publishedIds).not.toContain(row.id);
    expect(await publicNoticeCode(row.id)).toBe('notify.notice_not_found');
  }
  expectAnswered(await openHome());
  for (const row of drafts) await expect(page.getByText(row.title)).toHaveCount(0);
  const feed = await answerAfterNavigation(
    page,
    (res) => res.url().includes('/notify.notices'),
    () => page.goto('/notice'),
  );
  expect((await feed).ok()).toBe(true);
  for (const row of drafts) {
    await expect(page.getByTestId(`notice-${row.id}`)).toHaveCount(0);
    await expect(page.getByText(row.title)).toHaveCount(0);
  }
  for (const row of drafts) {
    await page.goto(`/notice/${row.id}`);
    await expect(page.getByRole('heading', { name: 'This notice is not published' })).toBeVisible();
    await expect(page.getByText(row.title)).toHaveCount(0);
  }
}

test(`${J} #2 a published announcement shows once, with its kind and a link to the notice`, async () => {
  test.setTimeout(3 * 60_000);
  expect((await publishNotice(announcement, `${J}:${RUN}:announcement`)).status).toBe('published');
  // The same public reads that leave drafts out do hold a published notice, so their "absent" in #4 can fail.
  expect((await publishedNotices()).map((n) => n.id)).toContain(announcement.id);
  expect(await publicNoticeCode(announcement.id)).toBeNull();
  expectAnswered(await openHome());
  const strip = page.getByRole('status', { name: 'Announcement' });
  await expect(strip).toHaveCount(1);
  await expect(strip).toContainText('Announcement');
  await expect(strip.getByText(`TEST announcement ${RUN}`, { exact: true })).toHaveCount(1);
  await expect(page.getByText(`TEST announcement ${RUN}`, { exact: true })).toHaveCount(1);
  await expect(strip.getByRole('link', { name: 'All notices' })).toHaveAttribute('href', '/notice');
  await strip.getByRole('link', { name: 'Read' }).click();
  await expect(page).toHaveURL(new RegExp(`/notice/${announcement.id}$`));
  await expect(page.getByText(`TEST announcement ${RUN}`).first()).toBeVisible();
});

test(`${J} #3 during an open maintenance window, a banner shows its title and end time`, async () => {
  test.setTimeout(3 * 60_000);
  const published = await publishNotice(maintenance, `${J}:${RUN}:maintenance`);
  expect(published.status).toBe('published');
  await openHome();
  const banner = page.getByRole('status', { name: 'Maintenance' });
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText(`TEST maintenance ${RUN}`);
  await expect(banner).toContainText(`Until ${dayTime(published.endsAt)}`);
  await expect(banner.getByRole('link', { name: 'Read' })).toHaveAttribute('href', `/notice/${maintenance.id}`);
  // The announcement strip is still there, once, under the banner.
  await expect(page.getByRole('status', { name: 'Announcement' })).toHaveCount(1);
});

test(`${J} #4 beside a live announcement and maintenance window, the kept draft still never reaches the customer`, async () => {
  test.setTimeout(3 * 60_000);
  expect((await deskRow(kept)).status).toBe('draft');
  await expectDraftsHidden([kept]);
  // Home still shows the two published notices on the same load, so the draft's absence sits beside live rows.
  expectAnswered(await openHome());
  await expect(page.getByRole('status', { name: 'Announcement' })).toHaveCount(1);
  await expect(page.getByRole('status', { name: 'Maintenance' })).toHaveCount(1);
  await expect(page.getByText(kept.title)).toHaveCount(0);
});

// Last: it stops and starts svc-notify, so a red here skips no other step.
test(`${J} #1 with the notice service down, Home draws no strip and no banner, the rest of Home is unaffected, and one line per failed read is logged`, async () => {
  test.setTimeout(15 * 60_000);
  await withNotifyStopped(async () => {
    const warnings = [];
    const onConsole = (msg) => msg.type() === 'warning' && msg.text().startsWith('home notices:') && warnings.push(msg.text());
    page.on('console', onConsole);
    try {
      const { status, current } = await openHome();
      expect(status.ok).toBe(false);
      expect(current.ok).toBe(false);
      await expectNoNoticeRows();
      // The rest of Home still draws: its heading and its own sections, with no page-level error.
      await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
      await expect(page.getByRole('main')).not.toContainText('Something went wrong');
      // One line per failed read: Home re-reads, so a line may repeat; each read's line is there, and no other.
      await expect.poll(() => new Set(warnings).size).toBe(2);
      expect([...new Set(warnings)].sort()).toEqual([
        expect.stringMatching(/^home notices: announcements unread \(\S+\)$/),
        expect.stringMatching(/^home notices: notice status unread \(\S+\)$/),
      ]);
    } finally {
      page.off('console', onConsole);
    }
  });
});

// Last: it restarts svc-ops. Not a step of its own: the owner's strip count is a blank owner value, which refuses with
// its typed code rather than drawing any number of notices (AGENTS.md floor 8).
test(`${J} with the owner's strip count blank, Home refuses home.notice_strip_limit_unset and the strip says "not set"`, async ({
  browser,
}) => {
  test.setTimeout(300_000);
  // Home's strip shows as many of the latest announcements as the owner's strip count (svc-ops home.config,
  // OPS_HOME_NOTICE_STRIP_LIMIT). The stack sets a TEST count for the other steps; here svc-ops restarts with it blank.
  const blankCount = (blank) => restartWith('ops', 'LOCAL_STACK_OPS_HOME_NOTICE_STRIP_LIMIT', !blank);
  const context = await browser.newContext({ baseURL: ORIGIN });
  const person = await context.newPage();
  blankCount(true);
  try {
    await signUp(person, 'hml');
    // With the strip count blank, Home's strip says it is not set, with the typed code, rather than drawing any number
    // of notices.
    await person.goto('/home');
    await expect(person.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
    const unset = person.locator('[data-code="home.notice_strip_limit_unset"]');
    await expect(unset).toContainText(/not set/i, { timeout: 15_000 });
    await expect(person.locator('[data-testid="home-notice"][data-kind="announcement"]')).toHaveCount(0);
  } finally {
    blankCount(false);
    await context.close();
  }
});
