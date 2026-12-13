// World: book, restart
import { test, expect } from './journey.mjs';
import { draftNotice, publishNotice } from './notices.mjs';
import { restartService } from './stack.mjs';

// J-cex-spot-15, in the running app (docs/roadmap/journeys.json): a developer builds a trading bot against the API.
// One test per step, titled "J-cex-spot-15 #<n>", checking what the step's words say. The steps here read the portal,
// the error catalogues, the changelog and the bot policy; nothing places an order or moves money. Step #4 and the API
// steps live in J-cex-spot-15-api.pw.mjs with the user-venue door on. #2 publishes two TEST changelog entries through
// the founders' four-eyes desk, as an operator would. #3 restarts svc-trade with a TEST bot policy published
// (`LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY=on`) and puts it back in the same step.
const J = 'J-cex-spot-15';

test.describe.configure({ mode: 'default' });

/** The app's own "no such route" screen, and the portal's "no such developer page": a dead entry shows one of them. */
const DEAD = /Page not found|Nothing lives at this address|No such developer page/;

test(`${J} #1 opens /developers: each listed surface links to a real route, and none is a dead entry`, async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/developers');
  await expect(page.getByRole('heading', { name: 'Developers', level: 1 })).toBeVisible();
  const main = page.getByRole('main');
  // Every link the portal home lists, read from the page itself, so a surface added later is covered too. The public
  // pages' own footer stands inside the app's main below the home, and its links are not surfaces the portal lists.
  const hrefs = [
    ...new Set(
      await page
        .getByTestId('developers-home')
        .getByRole('link')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? '')),
    ),
  ];
  expect(hrefs.length, 'the home lists its surfaces').toBeGreaterThan(20);
  for (const href of hrefs) {
    // Each entry is an address inside the app: no empty link, no "#", no off-site address.
    expect(href, `entry ${JSON.stringify(href)}`).toMatch(/^\/[a-z]/);
  }
  for (const href of hrefs) {
    await page.goto(href);
    const opened = page.getByRole('main');
    // A real route draws its own page with a top heading, and neither not-found screen.
    const title = opened.getByRole('heading', { level: 1 }).first();
    await expect(title, `${href} has its own page`).toBeVisible();
    if (href.split(/[?#]/)[0] !== '/developers' && (await title.textContent())?.trim() === 'Developers') {
      // A folded address (/developers/hosts, /developers/downloads) opens the home in place at its own part: focus
      // lands on that part's heading, so the reader is taken to the surface the link named, not the top of the home.
      await expect(page, `${href} keeps its address`).toHaveURL((url) => url.pathname === href.split(/[?#]/)[0]);
      await expect(opened.locator('h2:focus'), `${href} opens at its part`).toHaveCount(1);
      await expect(opened.locator('h2:focus'), `${href} opens at its part`).not.toHaveText('');
    }
    await expect(opened, `${href} is not a dead entry`).not.toContainText(DEAD);
    // A section whose page is not written yet says what it is waiting on: an honest state on a real route, never a
    // blank page. A folded address (/developers/hosts, /developers/downloads) opens the home in place, whose waiting
    // rows say it in their own words ("Not published — waiting on …"), so each row is read on its own.
    for (const wait of await opened.locator('[data-waits-for]').all()) await expect(wait).toContainText(/waiting on /i);
  }
  // The two surfaces a bot builder reads first are listed and written here.
  await page.goto('/developers');
  await page.getByRole('main').getByRole('link', { name: 'Your own orders need a key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All developer sections', level: 2, exact: true })).toBeFocused();
  for (const name of ['Order types', 'Bot policy']) {
    const link = main.locator('li[data-section-state]').getByRole('link', { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link.locator('xpath=..')).toHaveAttribute('data-section-state', 'page');
  }
});

test(`${J} #2 reads the error format and the changelog: each code with its severity and category, and changelog notices in the chosen language`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  // Each error code, in both catalogues, names its severity and its category, in columns of its own.
  for (const [path, id] of [
    ['/developers/errors', 'trade-errors-catalogue'],
    ['/developers/errors/auth', 'auth-errors-catalogue'],
  ]) {
    await page.goto(path);
    const table = page.getByTestId(id);
    // Web-first: the route draws the table after it loads, so wait for the columns rather than read them once.
    const head = table.locator('thead th');
    await expect(head.nth(3), `${path} has a severity column`).toHaveText('Severity');
    await expect(head.nth(4), `${path} has a category column`).toHaveText('Category');
    const rows = table.locator('tbody tr');
    expect(await rows.count()).toBeGreaterThan(0);
    for (const row of await rows.all()) {
      await expect(row).toHaveAttribute('data-severity', /^(error|temporary|uncertain)$/);
      await expect(row).toHaveAttribute('data-category', /^(request|authentication|signature|permission|account|platform)$/);
      await expect(row.locator('td').nth(2)).toHaveText(/^(Error|Temporary|Uncertain): \S/);
      await expect(row.locator('td').nth(3)).toHaveText(/^(Request|Authentication|Signature|Permission|Account|Platform)$/);
    }
  }
  // An order body refusal and the posting freeze differ in severity: one is fixed, the other waits.
  await page.goto('/developers/errors');
  await expect(page.locator('#trade\\.validation_failed')).toHaveAttribute('data-severity', 'error');
  await expect(page.locator('#posting_frozen')).toHaveAttribute('data-severity', 'temporary');

  // Two TEST changelog entries, published as founders publish them: one the operator also wrote in Spanish, one only in
  // English. Each run's titles are its own, so an earlier run's entries never stand in for these.
  const run = Date.now().toString(36);
  const es = { title: `TEST ${run}: nuevo campo en las órdenes`, body: `TEST ${run}: envía el campo nuevo con cada orden.` };
  const translated = { title: `TEST ${run}: a new order field`, body: `TEST ${run}: send the new field with each order.` };
  const englishOnly = { title: `TEST ${run}: a new market data stream`, body: `TEST ${run}: subscribe to the new stream.` };
  for (const [key, text, translations] of [
    [`${run}-es`, translated, { es }],
    [`${run}-en`, englishOnly, null],
  ]) {
    const draft = await draftNotice({
      kind: 'changelog',
      ...text,
      minutes: 10,
      key: `${J}-${key}`,
      changelog: { area: 'trading', breaking: false },
      ...(translations ? { translations } : {}),
    });
    expect((await publishNotice(draft, `${J}-${key}`)).status).toBe('published');
  }

  // A developer who chose Spanish (on the sign-in page's language menu, kept in this browser) reads the changelog.
  await page.goto('/login');
  await page.getByLabel('Language').selectOption('es');
  await page.goto('/developers/changelog');
  await expect(page.getByRole('heading', { name: 'Registro de cambios', level: 2 })).toBeVisible();
  const inSpanish = page.locator('article').filter({ has: page.getByRole('heading', { name: es.title, exact: true }) });
  await expect(inSpanish).toHaveCount(1);
  await expect(inSpanish).toHaveAttribute('lang', 'es');
  await expect(inSpanish).toContainText(es.body);
  await expect(inSpanish.getByTestId('changelog-not-in-language')).toHaveCount(0);
  // The entry with no Spanish text shows its English source, marked as English, and says so in Spanish.
  const notTranslated = page.locator('article').filter({ has: page.getByRole('heading', { name: englishOnly.title, exact: true }) });
  await expect(notTranslated).toHaveCount(1);
  await expect(notTranslated).toHaveAttribute('lang', 'en');
  await expect(notTranslated.getByTestId('changelog-not-in-language')).toHaveText(
    'Esta entrada no tiene texto en tu idioma, así que se muestra en inglés.',
  );

  // Back in English, the same entry reads in English, with no note.
  await page.goto('/login');
  await page.getByLabel('Idioma').selectOption('en');
  await page.goto('/developers/changelog');
  await expect(page.getByRole('heading', { name: 'Changelog', level: 2 })).toBeVisible();
  const inEnglish = page.locator('article').filter({ has: page.getByRole('heading', { name: translated.title, exact: true }) });
  await expect(inEnglish).toHaveAttribute('lang', 'en');
  await expect(inEnglish).toContainText(translated.body);
  await expect(page.getByRole('heading', { name: es.title })).toHaveCount(0);
});

test(`${J} #3 reads the bot policy: "Bot policy: not yet published" until it is, and nothing claims permission`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const listed = page.getByRole('navigation', { name: 'Contents', exact: true }).getByRole('link', { name: /^Bot policy/ });
  const state = page.getByTestId('developers-bot-policy-state');

  // "until it is": once a policy is published (here the stack's TEST policy, tooling/profiles/test-owner-values/trade.json
  // TRADE_DEVELOPER_BOT_POLICY), svc-trade answers its text and the page shows exactly that text, with no unpublished mark.
  const POLICY =
    "TEST bot policy, not an owner decision: a bot trades only through an API key with the Trade permission and the agent permission its owner's wallet signed, within the published rate limits.";
  try {
    await restartService('trade', { LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY: 'on' });
    const published = await page.request.get('/api/trade/developer-portal/bot-policy');
    expect(published.status(), await published.text()).toBe(200);
    expect(await published.json()).toEqual({ policy: POLICY });
    await page.goto('/developers');
    await expect(listed).toBeVisible();
    await expect(listed).not.toContainText('Not published');
    await listed.click();
    await expect(page).toHaveURL(/\/developers\/bot-policy$/);
    await expect(state).toHaveAttribute('data-state', 'set');
    await expect(state).toHaveText(POLICY);
    await expect(page.getByRole('main')).not.toContainText('Bot policy: not yet published');
  } finally {
    await restartService('trade', { LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY: undefined });
  }

  // The owner has published no bot policy, and the stack sets none by default: svc-trade answers its one refusal, and
  // the page says so.
  const read = await page.request.get('/api/trade/developer-portal/bot-policy');
  expect(read.status(), await read.text()).toBe(503);
  expect((await read.json()).code).toBe('trade.developer_bot_policy_unset');

  await page.goto('/developers');
  await expect(listed).toContainText('Not published');
  await listed.click();
  await expect(page).toHaveURL(/\/developers\/bot-policy$/);
  await expect(page.getByRole('heading', { name: 'Bot policy', level: 1, exact: true })).toBeVisible();
  await expect(state).toHaveAttribute('data-state', 'unset');
  await expect(state).toHaveAttribute('data-code', 'trade.developer_bot_policy_unset');
  await expect(state).toContainText('Bot policy: not yet published');
  // Nothing on the page, or in its machine-readable variant, claims a bot is allowed.
  const CLAIM = /\b(?:bots? (?:are|is) (?:allowed|permitted)|you may (?:run|use) a bot|permission to run a bot is granted)\b/i;
  await expect(page.getByRole('main')).not.toContainText(CLAIM);
  await expect(page.getByRole('main')).toContainText('Nothing on this site grants permission to run a bot.');
  // The machine-readable variant is static, so it states no policy either way: it names the live read instead.
  const markdown = await page.request.get('/developers/bot-policy.md');
  expect(markdown.status()).toBe(200);
  const text = await markdown.text();
  expect(text).toContain('GET /api/trade/developer-portal/bot-policy');
  expect(text).not.toMatch(CLAIM);
  await stepPicture();
});
