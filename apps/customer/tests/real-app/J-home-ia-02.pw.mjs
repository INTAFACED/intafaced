// World: stack, restart
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { uuidOf } from './merchant.mjs';
import { api, EDGE, mailedCodes, nextMailedCode, ORIGIN, restartService } from './stack.mjs';
import { ADMIN } from './admin.mjs';
import { chooseLayout, pageRow, search, searchGroup, settledSearch } from './header-search.mjs';
import { venueForThisFile } from './venue.mjs';
import { askCode, sheet, typeCode } from './way-in.mjs';
import { asBeta, BETA, betaScreens } from './as-beta.mjs';
import { findRoom, rooms } from '../../src/app/navigation.ts';
import { isHiddenPath } from '../../src/app/feature-registry.ts';
import { betaHides, setBetaAccess } from '../../src/app/beta-volt.ts';

// J-home-ia-02, in the running app (docs/roadmap/journeys.json): I find any room I need. Tests titled "J-home-ia-02 #<n>"
// prove a whole step. One TEST person, signed up once; the signed-out step uses a fresh browser; #7 has a verified TEST
// person who owns a TEST business account at the bank, to search from in Personal and in Business.
// Each step takes its picture with `stepPicture()` on the screen its words name, before it moves on.
//
// The hosted beta: steps 1 to 4 and 7 test only the doors, More
// tiles and search results the hosted beta shows; the parked and blocked rooms are J-home-ia-13's. The beta's build differs
// from the stack's in two ways: vite.config.ts `betaVolt` defines `__BETA_VOLT_ROOMS__`, the rooms list made by
// `betaRoomList(beta-screens.json's rooms, the route table)`, and every menu, More tile, search result and room route reads
// it at run time (apps/customer/src/app/beta-volt.ts `betaRooms`). Each page here is given that same value, made the same
// way from the same files, before the app loads, so the app in the browser draws the beta's own doors, rows, tiles and
// search and sends a hidden room's address to the nearest room it shows, or Home, as the hosted beta does. The other
// difference, the beta's JSX runtime that drops in-room links to hidden rooms (beta-links.ts), is not applied: a room here
// may still draw such a link, so a press on one would land on another address and fail, which makes these steps stricter
// than the beta.
const J = 'J-home-ia-02';
const RUN = Date.now().toString(36);
// A published help article in the platform's own catalogue (svc-support kb-catalog, kb-account-access).
const ARTICLE = 'Sign-in and account access';

const BETA_ROOMS = new Set(betaScreens.rooms);

/**
 * What the beta's own code answers, here in the test, for an account that can use `access` (beta-volt.ts BetaNeed): the
 * same list defined for the length of `fn` only, so no other test file in this worker sees it.
 */
function inBeta(access, fn) {
  globalThis.__BETA_VOLT_ROOMS__ = BETA;
  setBetaAccess(access);
  try {
    return fn();
  } finally {
    delete globalThis.__BETA_VOLT_ROOMS__;
    setBetaAccess({});
  }
}

/**
 * What the beta's menus let this account use, read where the app reads it (BetaAccess.ts): a business when the bank lists
 * one it belongs to, and the venue when svc-trade's user-venue door answers enabled. Staking and vaults are left no: no
 * room of theirs is in the beta's list, so the beta hides them whatever the venue answers.
 */
async function accessOf(person) {
  const own = await api(person);
  const venue = await own.get('/api/v1/venue/status');
  const businesses = await own.get(`/api/bank/trpc/business.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  const list = businesses.status === 200 ? (businesses.body?.result?.data ?? []) : [];
  return {
    venue: venue.status === 200 && venue.body?.enabled === true,
    business: list.some((row) => row.status === 'active'),
  };
}

/** Whether the hosted beta shows `href`'s room: a room of its list, or a room of an area the beta never hides (public pages). */
function betaShows(href) {
  const path = href.split(/[?#]/)[0];
  const room = findRoom(path);
  return (
    Boolean(room) &&
    !betaHides(path, BETA) &&
    (BETA_ROOMS.has(room.path) || !['home', 'money', 'trade', 'pay', 'more', 'person', 'web3'].includes(room.area))
  );
}

/** The page opened its room: the address is `href`'s (the beta sends a hidden room's address elsewhere), the room drew, and it is not a sign-in wall. */
async function openedRoom(page, href, label) {
  const path = href.split(/[?#]/)[0];
  await expect(page, `${label}: ${href} opens`).toHaveURL((url) => url.pathname === path);
  await expect(page.locator('main').first(), `${label}: ${href} draws its room`).not.toBeEmpty();
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true }), `${label}: ${href} needs no sign-in`).toHaveCount(
    0,
  );
}

// Not serial: a step that is not built yet fails alone and the next worker signs a new person up and goes on.
test.describe.configure({ mode: 'default' });
// The launch-desk stack runs custody off and test markets off, as the hosted beta does: our own book's listings stay
// paused and TEST fixtures stay hidden, so svc-trade's user-venue door is on for this file (venueForThisFile) to serve
// the beta's live Markets rows (#8) and venue-gated rooms (#1, #2).
venueForThisFile(test);

let who;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asBeta(context);
  const page = await context.newPage();
  who = await signUp(page, 'nav');
  await context.close();
});

const mainNav = (page) => page.getByRole('navigation', { name: 'Main navigation', exact: true });
const doorItem = (page, door) =>
  mainNav(page)
    .getByTestId('tb-item')
    .filter({ has: page.locator('[data-testid="tb-tab"]', { hasText: new RegExp(`^${door}$`) }) });

/** The rows of one top-bar door's dropdown, as { href, title, advanced } (advanced: the row sits under the Advanced heading). */
async function dropdown(page, door) {
  const item = doorItem(page, door);
  await item.hover();
  const menu = item.getByRole('group', { name: door });
  await expect(menu).toBeVisible();
  return menu.locator('a').evaluateAll((links) =>
    links.map((link) => ({
      href: link.getAttribute('href'),
      title: link.querySelector('strong')?.textContent?.trim() ?? '',
      advanced: Boolean(link.closest('ul[aria-label="Advanced"]')),
    })),
  );
}

/**
 * Runs `fn` with svc-ops restarted on one owner value blank (`LOCAL_STACK_OPS_<NAME>=off`,
 * tooling/scripts/local-stack-services/ops.mjs), and restarts it on the TEST value after, even when `fn` fails.
 */
async function withOpsValueBlank(key, fn) {
  await restartService('ops', { [key]: 'off' });
  try {
    return await fn();
  } finally {
    await restartService('ops', { [key]: null });
  }
}

const DOORS = ['Home', 'Money', 'Trade', 'Pay', 'More'];

/**
 * The full app's top bar for `who` in `mode` (the stack's build, no beta list): each door's own address and its dropdown's
 * rows, read from a browser of its own, so what the beta keeps of it is judged against the menu as built, not a copy.
 */
async function fullMenu(browser, mode) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await signIn(page, who);
    await chooseLayout(page, mode);
    await expect(mainNav(page).getByTestId('tb-tab')).toHaveText(DOORS);
    const doors = [];
    for (const door of DOORS) {
      const tab = doorItem(page, door).getByTestId('tb-tab');
      const href = await tab.getAttribute('href');
      const rows = (await tab.getAttribute('aria-expanded')) === null ? [] : await dropdown(page, door);
      doors.push({ door, href, rows: rows.map((row) => row.href) });
    }
    return doors;
  } finally {
    await context.close();
  }
}

/**
 * What the hosted beta keeps of the full menu, by the beta's own rule (feature-registry.ts isHiddenPath with the beta's
 * list, for this account): each row whose room it shows; a door's own address, or its first kept row when the beta hides
 * the door's own room; a door left with neither is dropped.
 */
function betaMenu(full, access) {
  const hidden = (href) => inBeta(access, () => isHiddenPath(href.split(/[?#]/)[0]));
  return full.flatMap(({ door, href, rows }) => {
    const kept = rows.filter((row) => !hidden(row));
    if (!hidden(href)) return [{ door, href, own: href, rows: kept }];
    return kept.length ? [{ door, href: kept[0], own: href, rows: kept }] : [];
  });
}

test(`${J} #1 the top bar has five doors, the same five on the phone bar; every door and row opens a room the hosted beta shows, a door whose room it hides opens its first shown row, and Simple and Pro list the same rooms`, async ({
  browser,
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const access = await accessOf(who);
  const expected = {};
  for (const mode of ['Pro', 'Simple']) expected[mode] = betaMenu(await fullMenu(browser, mode), access);
  await asBeta(page.context());
  await signIn(page, who);

  const seen = {};
  for (const mode of ['Pro', 'Simple']) {
    await chooseLayout(page, mode);
    const tabs = expected[mode];
    // Five doors (one Money door), each one the beta keeps.
    expect(
      tabs.map((tab) => tab.door),
      `the beta's doors in ${mode}`,
    ).toEqual(DOORS);
    await expect(mainNav(page).getByTestId('tb-tab')).toHaveText(DOORS);
    seen[mode] = {};
    for (const tab of tabs) {
      const tabLink = doorItem(page, tab.door).getByTestId('tb-tab');
      // Every door opens a room the beta shows. A door whose own room the beta hides (Pay's /pay) opens its first row
      // the beta shows instead.
      await expect(tabLink, `${tab.door}'s door in ${mode} (its own room ${tab.own})`).toHaveAttribute('href', tab.href);
      expect(betaShows(tab.href), `${tab.door}'s door ${tab.href} opens a room the beta shows`).toBe(true);
      if (!tab.rows.length) continue;
      // Its dropdown lists exactly the rows the beta keeps, in order, each a room the beta shows.
      await expect
        .poll(async () => (await dropdown(page, tab.door)).map((row) => row.href), { message: `${tab.door}'s rows in ${mode}` })
        .toEqual(tab.rows);
      seen[mode][tab.door] = await dropdown(page, tab.door);
      for (const row of seen[mode][tab.door]) expect(betaShows(row.href), `${row.href} in ${tab.door} is a room the beta shows`).toBe(true);
    }
  }
  // Simple and Pro list the same shown rooms in each door; Simple only sets the advanced ones under their own heading.
  for (const door of Object.keys(seen.Pro)) {
    expect(seen.Simple[door].map((row) => row.href).sort(), `${door}: Simple lists Pro's rooms`).toEqual(
      seen.Pro[door].map((row) => row.href).sort(),
    );
    expect(
      seen.Pro[door].some((row) => row.advanced),
      `${door} in Pro has no Advanced group`,
    ).toBe(false);
  }

  // Every door and every row, pressed in the top bar, opens its room, never one the beta sends elsewhere.
  const tabs = expected.Simple;
  for (const tab of tabs) {
    await page.goto('/home');
    await doorItem(page, tab.door).getByTestId('tb-tab').click();
    await openedRoom(page, tab.href, `the ${tab.door} door`);
    for (const row of seen.Simple[tab.door] ?? []) {
      await page.goto('/home');
      const item = doorItem(page, tab.door);
      await item.hover();
      await item.getByRole('group', { name: tab.door }).locator(`a[href="${row.href}"]`).click();
      await openedRoom(page, row.href, `${tab.door} > ${row.title || row.href}`);
    }
  }

  // On a phone the same five doors sit in the bottom bar, in the same order and to the same rooms, More included.
  await page.goto('/home');
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneBar = page.getByRole('navigation', { name: 'Customer doors on phone', exact: true });
  await expect(phoneBar.getByRole('link')).toHaveText(DOORS);
  expect(await phoneBar.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(
    tabs.map((tab) => tab.href),
  );
  const pay = tabs.find((tab) => tab.door === 'Pay');
  await phoneBar.getByRole('link', { name: 'Pay', exact: true }).click();
  await openedRoom(page, pay.href, 'the phone Pay door');
  await phoneBar.getByRole('link', { name: 'More', exact: true }).click();
  await openedRoom(page, '/more', 'the phone More door');

  // Back on the computer, in Simple: the five doors, and Trade's dropdown open with its Advanced group under its heading.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/home');
  await expect(mainNav(page).getByTestId('tb-tab')).toHaveText(DOORS);
  // After a fresh load the venue-gated rows (Positions) join once the venue-mode read answers, so the read waits for
  // them, as the reads above do.
  await expect
    .poll(async () => (await dropdown(page, 'Trade')).map((row) => row.href), { message: "Trade's rows back in Simple" })
    .toEqual(seen.Simple.Trade.map((row) => row.href));
  await stepPicture();
});

// #2's route table: the app's one list of rooms (apps/customer/src/app/navigation.ts), read here as the app reads it, with
// the beta's rule. A room is a page of its own when it is no alias, no parameter route, not hidden (in the beta: not hidden
// by the beta), not a founder desk and not one of the merchant portal's inner pages. It is listed under its door, or under
// Web3, Account or Information for the rooms outside every door.
const ownPage = (room) =>
  !room.alias &&
  !room.hidden &&
  room.area !== 'team' &&
  !/[:*]/.test(room.path) &&
  (!room.business || room.path === '/pay/merchant' || room.path === '/bank/business') &&
  !isHiddenPath(room.path);
const groupOf = (room) =>
  room.area === 'public' ? 'Information' : room.area === 'web3' ? 'Web3' : room.area === 'person' ? 'Account' : room.door;

test(`${J} #2 More and All services have a tile for every room of the one route table that the hosted beta shows, and every tile opens its room`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const access = await accessOf(who);
  await asBeta(page.context());
  await signIn(page, who);
  await page.goto('/more');
  const main = page.locator('main');
  await expect(main.getByRole('heading', { level: 1, name: 'More', exact: true })).toBeVisible();

  // All services: one link for every room of the route table that is a page of its own and that the beta shows, under its
  // group, and nothing else.
  const index = main.locator('section[aria-labelledby="more-all-services"]');
  await expect(index.getByRole('heading', { name: 'All services', exact: true })).toBeVisible();
  const expected = inBeta(access, () => {
    const groups = new Map();
    for (const room of rooms.filter(ownPage)) {
      const group = groupOf(room);
      if (!group) throw new Error(`${room.path} has no door or area group`);
      if (![...groups.values()].some((paths) => paths.includes(room.path))) groups.set(group, [...(groups.get(group) ?? []), room.path]);
    }
    return groups;
  });
  expect([...expected.values()].flat().length, 'rooms of the route table the beta shows as pages of their own').toBeGreaterThan(20);
  for (const path of [...expected.values()].flat()) expect(betaShows(path), `${path} is a room the beta shows`).toBe(true);
  const readIndex = () =>
    index.locator('section[aria-labelledby^="more-index-"]').evaluateAll((groups) =>
      groups.map((group) => ({
        id: group.getAttribute('aria-labelledby').replace('more-index-', ''),
        links: [...group.querySelectorAll('a')].map((link) => ({ href: link.getAttribute('href'), text: link.textContent.trim() })),
      })),
    );
  const byGroup = (shown) => Object.fromEntries(shown.map((group) => [group.id, group.links.map((link) => link.href).sort()]));
  const want = Object.fromEntries([...expected].map(([id, paths]) => [id, [...paths].sort()]));
  // The index follows the route table and the beta's rule, so no list of tiles is kept by hand: a room added to the table
  // is in `expected` on the next run and must show here.
  await expect
    .poll(async () => byGroup(await readIndex()), { message: 'All services: a link for every room the beta shows, and only those' })
    .toEqual(want);
  const shown = await readIndex();
  for (const group of shown) for (const link of group.links) expect(link.text, `${link.href} is named`).not.toBe('');
  // The parked and blocked rooms are J-home-ia-13's: the beta lists none of them.
  for (const parked of ['/chain', '/dex', '/protocol']) await expect(index.locator(`a[href="${parked}"]`), parked).toHaveCount(0);

  // Every tile More shows is a room the beta shows.
  const tiles = await main.getByTestId('more-tile').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  expect(tiles.length, 'More shows tiles').toBeGreaterThan(0);
  for (const href of tiles) expect(betaShows(href), `the ${href} tile is a room the beta shows`).toBe(true);
  await stepPicture();

  // Every tile and every link of All services, pressed, opens its room, never one the beta sends elsewhere.
  const links = [...new Set([...tiles, ...shown.flatMap((group) => group.links.map((link) => link.href))])];
  for (const href of links) {
    await page.goto('/more');
    await main.locator(`a[href="${href}"]`).first().click();
    await openedRoom(page, href, 'More');
  }
});

test(`${J} #3 typing "convert" in the header search shows the Trade > Convert row with its path, and Enter opens /trade/convert`, async ({
  page,
  stepPicture,
}) => {
  await asBeta(page.context());
  await signIn(page, who);
  await page.goto('/home');
  const panel = await search(page, 'convert');
  const row = panel.getByRole('option').filter({ hasText: 'Trade > Convert' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Convert');
  // The first row is Convert; Enter opens the active row.
  await expect(panel.getByRole('option').first()).toContainText('Trade > Convert');
  await stepPicture();
  await page.getByRole('combobox', { name: 'Search markets', exact: true }).press('Enter');
  await openedRoom(page, '/trade/convert', 'Enter on Convert');
});

test(`${J} #4 typing "chain", a room the hosted beta does not show, finds no result for it, and no result opens "Not in this beta"`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await asBeta(page.context());
  await signIn(page, who);
  await page.goto('/home');
  // The room: Chain (/chain), which the beta hides.
  expect(findRoom('/chain')?.path, '/chain is a room of the route table').toBe('/chain');
  expect(betaShows('/chain'), '/chain is a room the beta hides').toBe(false);
  const panel = await settledSearch(page, 'chain');
  await expect(
    panel
      .getByRole('option')
      .filter({ hasText: /Chain/ })
      .filter({ hasText: / > Chain/ }),
  ).toHaveCount(0);
  await expect(searchGroup(panel, 'Pages')).toHaveCount(0);
  await stepPicture();

  // Whatever the search does offer (markets, Help) opens a room the beta shows: each result, pressed in turn.
  const count = await panel.getByRole('option').count();
  expect(count, 'the search offers at least Help').toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await page.goto('/home');
    const again = await settledSearch(page, 'chain');
    await expect(again.getByRole('option')).toHaveCount(count);
    const option = again.getByRole('option').nth(i);
    const words = (await option.innerText()).replace(/\s+/g, ' ').trim();
    await option.click();
    await expect(page, `"${words}" leaves Home`).not.toHaveURL((url) => url.pathname === '/home');
    const path = new URL(page.url()).pathname;
    expect(betaShows(path), `"${words}" opens ${path}, a room the beta shows`).toBe(true);
    await openedRoom(page, path, `"${words}"`);
  }
});

test(`${J} #5 typing a help article's title lists it under Help and opens it; with no help result limit set the search says so and still offers Help`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  await asBeta(page.context());
  await signIn(page, who);
  // The result limit is an owner value. With it blank on the running stack (svc-ops restarted without it), Help says
  // why it lists no articles and still offers Help itself.
  await withOpsValueBlank('LOCAL_STACK_OPS_HOME_SEARCH_RESULT_CAP', async () => {
    await page.goto('/home');
    const unset = await search(page, ARTICLE);
    await expect(
      searchGroup(unset, 'Help')
        .getByRole('status')
        .filter({ hasText: 'Help articles are hidden: no limit for the number of results is set.' }),
    ).toBeVisible();
    await expect(unset.getByRole('option', { name: ARTICLE, exact: true })).toHaveCount(0);
    await unset.getByRole('option', { name: 'Open Help', exact: true }).click();
    await expect(page).toHaveURL(/\/support$/);
  });

  // With the limit set, the article is listed under Help by the title a person reads, and opens.
  await page.goto('/home');
  const panel = await search(page, ARTICLE);
  const article = searchGroup(panel, 'Help').getByRole('option', { name: ARTICLE, exact: true });
  await expect(article).toBeVisible();
  await stepPicture();
  await article.click();
  await expect(page).toHaveURL(/\/helpdetail\?id=kb-account-access/);
  await expect(page.locator('main')).toContainText(ARTICLE);
});

/** The founders' search-miss total on the console's Notify desk (svc-notify `navMetrics.searchMisses`, admin:read). */
async function founderMisses(page) {
  await page.goto(`${ADMIN}/notify`);
  const panel = page.getByTestId('search-misses');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('search-misses-failed')).toHaveCount(0);
  const text = await panel.getByTestId('search-misses-total').innerText();
  const m = /^(\d+) miss(es)? from /.exec(text);
  if (!m) throw new Error(`the founders' search-miss total reads "${text}"`);
  return { total: Number(m[1]), panel };
}

test(`${J} #6 a search that finds nothing says so plainly, and one miss is counted for the founders without who searched`, async ({
  page,
  founders,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  // The founders' count before this person's miss, read where the founders read it.
  const { page: desk } = await founders.console('a');
  const before = await founderMisses(desk);
  await asBeta(page.context());
  await signIn(page, who);
  await page.goto('/home');
  const counted = [];
  const sentWith = [];
  page.on('request', async (req) => {
    if ((req.postData() ?? '').includes('search_miss')) {
      counted.push(req.postData());
      sentWith.push(await req.allHeaders());
    }
  });
  const words = `zq nothing ${RUN}`;
  const panel = await search(page, words);
  await expect(panel.getByRole('status').filter({ hasText: `No results for "${words}"` })).toBeVisible();
  // Help is still offered, so a miss has somewhere to go.
  await expect(panel.getByRole('option', { name: 'Open Help', exact: true })).toBeVisible();
  await stepPicture();

  // One count of kind search_miss goes to the founders' metrics desk (HM-desks-02), carrying neither the account nor
  // the words searched (storing the words is a separate owner switch, off while blank).
  await expect.poll(() => counted.length).toBe(1);
  expect(counted[0]).not.toContain(words);
  expect(counted[0]).not.toContain(RUN);
  expect(counted[0]).not.toContain(who.email);
  expect(counted[0]).not.toContain(who.handle);
  // It is sent signed out: no bearer token names the account.
  await expect.poll(() => sentWith.length).toBe(1);
  expect(sentWith[0].authorization ?? '', 'the miss carries no bearer token').toBe('');

  // svc-notify's count takes nothing but the kind: the same call, through Edge, with the account added is refused
  // before anything is counted, so no account or words can reach what it stores.
  const withAccount = await fetch(`${EDGE}/api/notify/trpc/navMetrics.searchMiss`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'search_miss', account: who.email, words }),
  });
  expect(withAccount.status, 'a miss that names the account is refused').toBe(400);
  expect(await withAccount.text()).toContain('BAD_REQUEST');

  // The founders' desk now counts this miss (others' misses may land too, so at least one more), and what it shows is a
  // count per day: neither the words searched nor who searched appear anywhere on it.
  await expect.poll(async () => (await founderMisses(desk)).total, { timeout: 30_000 }).toBeGreaterThan(before.total);
  const after = await founderMisses(desk);
  await expect(after.panel).not.toContainText(words);
  await expect(after.panel).not.toContainText(RUN);
  await expect(after.panel).not.toContainText(who.email);
  await expect(after.panel).not.toContainText(who.handle);
});

// #7's Business-only rooms: the route table's rooms marked `business` that a search can offer, Merchant home aside (it is
// not Business-only: it is how a Personal account finds the merchant set-up, navigation.ts searchRooms). The hosted beta's
// are those it shows an account that has a business.
const businessOnly = (hidden) =>
  rooms.filter(
    (room) =>
      room.business &&
      room.path !== '/pay/merchant' &&
      !room.alias &&
      !room.hidden &&
      room.area !== 'team' &&
      !/[:*]/.test(room.path) &&
      !hidden(room.path),
  );

test(`${J} #7 in Business mode "developer" finds the merchant Developer room under Pay and opens /pay/developer; in Personal mode Business-only rooms are absent from search`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  // A verified TEST person who owns a TEST business account at the bank (svc-bank business.create), so the account menu
  // offers its Business profile.
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  try {
    await asBeta(context);
    const page = await context.newPage();
    const owner = await signUp(page, 'nav7');
    await verify(page, owner);
    const name = `TEST Search ${RUN}`;
    const opened = await (
      await api(owner)
    ).post('/api/bank/trpc/business.create', {
      accountId: uuidOf(`${J}:business:${RUN}`),
      name,
      assetId: 'USDT',
      spendThreshold: '10',
    });
    expect(opened.status, `business.create: ${JSON.stringify(opened.body).slice(0, 300)}`).toBe(200);
    const access = await accessOf(owner);
    expect(access.business, 'the bank lists the business').toBe(true);
    // The Business-only rooms the beta shows this person, the Developer room among them.
    const offered = inBeta(access, () => businessOnly((path) => isHiddenPath(path)));
    expect(offered.map((room) => room.path)).toContain('/pay/developer');
    for (const room of offered) expect(betaShows(room.path), `${room.path} is a room the beta shows`).toBe(true);
    const developer = offered.find((room) => room.path === '/pay/developer');

    // Personal: none of them is offered, each searched by its own title, "developer" among them.
    await signIn(page, owner);
    await page.goto('/home');
    for (const room of offered) {
      const personal = await settledSearch(page, room.title);
      await expect(pageRow(personal, room), `${room.path} is absent in Personal`).toHaveCount(0);
    }
    const personalDeveloper = await settledSearch(page, 'developer');
    await expect(pageRow(personalDeveloper, developer), '/pay/developer for "developer" in Personal').toHaveCount(0);

    // Business: the owner picks the business profile in the account menu.
    await page.getByRole('button', { name: 'Account menu', exact: true }).click();
    await page.getByTestId('profile-business').filter({ hasText: name }).click();
    await page.goto('/home');
    // The same searches in Business offer every one of those rooms, so their absence above was the mode's doing.
    for (const room of offered) {
      const business = await settledSearch(page, room.title);
      await expect(pageRow(business, room), `${room.path} is offered in Business`).toBeVisible();
    }
    const found = await settledSearch(page, 'developer');
    const row = pageRow(found, developer);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Pay > Developer');
    await stepPicture(page);
    await row.click();
    await openedRoom(page, '/pay/developer', 'the Developer row');
  } finally {
    await context.close();
  }
});

test(`${J} #8 a deep link while signed out: public rooms open, private rooms ask to sign in and come back to the same room`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  await asBeta(context);
  const page = await context.newPage();
  // Public rooms open as they are, with their own content: Help's heading and answer search, the Markets list's rows.
  const main = page.getByRole('main');
  await page.goto('/help');
  await expect(page).toHaveURL(/\/help$/);
  await expect(main.getByRole('heading', { level: 1, name: 'How can we help?', exact: true })).toBeVisible();
  await expect(main.getByRole('textbox', { name: 'Search answers', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toHaveCount(0);
  await page.goto('/trade');
  await expect(page).toHaveURL(/\/trade$/);
  const markets = page.getByRole('grid', { name: 'Markets', exact: true });
  const marketRow = markets
    .getByRole('row')
    .filter({ has: page.getByTestId('mkt-name__ticker') })
    .first();
  await expect(markets).toBeVisible();
  await expect(marketRow).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toHaveCount(0);
  // The public pages' own Markets door opens the same Markets list, not "Page not found". `/` is the live desk, so the
  // door is read on the sign-in page's public header.
  await page.goto('/login');
  await page
    .getByRole('navigation', { name: 'Public navigation', exact: true })
    .first()
    .getByRole('link', { name: 'Markets', exact: true })
    .click();
  await expect(page).toHaveURL(/\/trade$/);
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toHaveCount(0);
  await expect(markets).toBeVisible();
  await expect(marketRow).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toHaveCount(0);
  // A private room, with its query, asks to sign in and then opens exactly that room.
  const target = '/money?asset=BTC';
  await page.goto(target);
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toBeVisible();
  // Signed out, the private room draws nothing of its own: no Money room (the sign-in page is titled with the room's
  // name, so the room is read by its own body, which must be there once signed in), no wallet region.
  await expect(main.getByTestId('assets-by-source')).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Your wallet', exact: true })).toHaveCount(0);
  await page.locator('main').getByRole('link', { name: 'Sign in', exact: true }).click();
  // The prompt opens the sign-in sheet over the room, and the code lands the person back in that same room.
  await expect(page.getByRole('dialog', { name: 'Sign in or create your account', exact: true })).toBeVisible();
  const seen = mailedCodes(who.email, 'login-code').length;
  await askCode(page, who.email);
  await typeCode(page, await nextMailedCode(who.email, seen, 20_000, 'login-code'));
  await expect(sheet(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`${target.replace('?', '\\?')}$`));
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toHaveCount(0);
  // It is the Money room itself (Assets on the launch model, WhereItSits), signed in: its own heading and wallet region,
  // and no sign-in form or link is left.
  await expect(main.getByRole('heading', { level: 1, name: 'Money', exact: true })).toBeVisible();
  await expect(main.getByTestId('assets-by-source')).toBeVisible();
  await expect(main.getByRole('region', { name: 'Your wallet', exact: true })).toBeVisible();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
  await expect(main.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0);
  await stepPicture(page);
  await context.close();
});
