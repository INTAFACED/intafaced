// World: stack
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { nextCode } from './identity-factors.mjs';
import { businessReadyPerson, openBusiness, uuidOf, verifiedBusiness } from './merchant.mjs';
import { DEVICE_KEY, EDGE, ORIGIN } from './stack.mjs';
import { chooseLayout, pageRow, search, searchGroup, settledSearch } from './header-search.mjs';
import { findRoom, rooms } from '../../src/app/navigation.ts';
import { tableIn } from './tables.mjs';
import { features, isHiddenPath } from '../../src/app/feature-registry.ts';
import { matchPath } from '../../src/app/path-match.ts';

// J-home-ia-13, in the running app (docs/roadmap/journeys.json): I reach a parked or blocked room and read its blocker.
// Tests titled "J-home-ia-13 #<n>" prove a whole step, on the full app (the stack's build, not the hosted beta's): the
// parked and blocked rooms the beta hides are reached here, by the top bar, More, search and their addresses. One TEST
// person, signed up once. #5 makes its own verified TEST merchant with one TEST card payment, and a TEST business profile
// to search from. Each step takes its picture with `stepPicture()` on the screen its words name, before it moves on.
const J = 'J-home-ia-13';
const RUN = Date.now().toString(36);

// Not serial: a step that is not built yet fails alone and the next worker signs a new person up and goes on.
test.describe.configure({ mode: 'default' });

let who;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  who = await signUp(page, 'nav');
  await page.close();
});

const mainNav = (page) => page.getByRole('navigation', { name: 'Main navigation', exact: true });

/** The rows of one top-bar door's dropdown, as { href, group } (group is the Advanced heading when the row sits under it). */
async function dropdown(page, door) {
  const item = mainNav(page)
    .getByTestId('tb-item')
    .filter({ has: page.locator('[data-testid="tb-tab"]', { hasText: new RegExp(`^${door}$`) }) });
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

test(`${J} #1 in Simple then in Pro the dropdowns are complete: /bank is its own Overview, not Money; Simple groups Advanced, Pro lists every row; every room is reachable by address and search`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  // Every row of each door's dropdown for a signed-in person, in order (the app's menu table, apps/customer/src/app/menus.ts);
  // `true` marks a row that sits under the Advanced heading in Simple.
  const MENUS = {
    Money: [
      ['/money'],
      ['/uc/recharge'],
      ['/uc/withdraw'],
      ['/bank/transfers'],
      ['/bank/spaces'],
      ['/bank/cards'],
      ['/bank/earn'],
      ['/bank/loans'],
      ['/money/activity'],
      ['/money/pnl', true],
      ['/uc/withdraw/address', true],
      ['/bank/ramps', true],
      ['/bank/analytics', true],
      ['/bank/business', true],
    ],
    Trade: [
      ['/trade/futures'],
      ['/trade/buy'],
      ['/trade/convert'],
      ['/trade/margin', true],
      ['/trade/options', true],
      ['/trade/copy', true],
      ['/trade/bots', true],
      ['/otc', true],
      ['/execution', true],
      ['/quant', true],
      ['/quant/editor', true],
      ['/trade/orders', true],
    ],
    Pay: [['/pay/send'], ['/pay/receive'], ['/pay/request'], ['/pay/bills'], ['/pay/global'], ['/p2p'], ['/pay/merchant']],
    More: [['/academy'], ['/more'], ['/support'], ['/view']],
  };
  const hrefs = (door) => MENUS[door].map(([href]) => href);
  const advancedOf = (door) => MENUS[door].filter(([, advanced]) => advanced).map(([href]) => href);
  await signIn(page, who);
  await chooseLayout(page, 'Pro');
  // Five doors (owner decision 2026-10-26, "One Money door"): Assets and Bank are one Money door.
  const DOORS = ['Home', 'Money', 'Trade', 'Pay', 'More'];
  await expect(mainNav(page).getByTestId('tb-tab')).toHaveText(DOORS);

  // Pro: every door lists every one of its rows, in order, flat (no Advanced group); Home is a plain link.
  const pro = {};
  for (const door of Object.keys(MENUS)) {
    pro[door] = await dropdown(page, door);
    expect(
      pro[door].map((row) => row.href),
      `${door} in Pro`,
    ).toEqual(hrefs(door));
    expect(
      pro[door].some((row) => row.advanced),
      `${door} in Pro has an Advanced group`,
    ).toBe(false);
  }
  // Money holds the holdings and the bank's rooms alike, the portfolio first.
  expect(pro.Money[0].href).toBe('/money');
  expect(pro.Money.map((row) => row.href)).toEqual(
    expect.arrayContaining(['/uc/recharge', '/uc/withdraw', '/bank/spaces', '/bank/earn', '/bank/loans', '/bank/cards']),
  );

  // /bank opens the Bank's own overview and stays there: not the Money page.
  await page.goto('/bank');
  await expect(page).toHaveURL(/\/bank$/);
  await expect(page.locator('main h1').first()).toHaveText('Bank');
  // Its own Overview: the Bank's overview room, whose rooms list names this page Overview.
  await expect(page.locator('main [data-template="overview"]').first()).toBeVisible();
  const bankRooms = page.getByRole('navigation', { name: 'Bank rooms', exact: true });
  await expect(bankRooms.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '/bank');
  await page.goto('/money');
  await expect(page).toHaveURL(/\/money$/);
  await expect(page.locator('main h1').first()).not.toHaveText('Bank');
  await expect(page.getByRole('navigation', { name: 'Bank rooms', exact: true })).toHaveCount(0);

  // Simple: the same rows in every door, the advanced ones under their own Advanced heading.
  await chooseLayout(page, 'Simple');
  const advanced = [];
  const every = [];
  for (const door of Object.keys(MENUS)) {
    const simple = await dropdown(page, door);
    expect(simple.map((row) => row.href).sort(), `${door} in Simple`).toEqual([...hrefs(door)].sort());
    expect(
      simple.filter((row) => row.advanced).map((row) => row.href),
      `${door}'s Advanced group`,
    ).toEqual(advancedOf(door));
    advanced.push(...simple.filter((row) => row.advanced));
    every.push(...simple);
  }

  // Every room in Simple, in every door, is reachable by its address and by the header search. Search offers a room under
  // its name in the route table (apps/customer/src/app/navigation.ts, searchRooms) and opens it. Two rows open a room that
  // search leaves out by the app's own rule, and only those: the Spot desk (/trade/spot/:pair is a detail route, hidden
  // from search; a pair's desk is found as a market) and Business approvals, a Business-only room that search offers in
  // Business mode only (#5 proves it is offered there and absent here). Both are still reached by their address here.
  const roomOf = (href) => findRoom(href.split('?')[0]);
  const unsearchable = (room) => room.hidden || room.alias || (room.business && room.path !== '/pay/merchant');
  expect(every.length, 'menu rows in Simple').toBe(Object.values(MENUS).flat().length);
  for (const { href } of every) expect(roomOf(href), `${href} opens a room of the route table`).toBeDefined();
  expect(
    every.filter(({ href }) => unsearchable(roomOf(href))).map(({ href }) => href),
    "the rows search leaves out by the app's rule",
  ).toEqual(['/bank/business', '/trade/spot/BTC-USDT']);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Each blocked Advanced row (its feature-registry row is `blocked`, apps/customer/src/app/feature-registry.ts) opens to its
  // own room, which says what it waits for. The words are the room's own copy, for this person: signed in, not verified.
  // `heading` is the room's h1; `says` is each sentence it shows, in `table` under `tab` when the room keeps its blocker
  // on a tab of its own.
  // None of these rooms carries a `data-blocker` mark (only the Web3 rooms and More's tiles do), so the words are checked.
  const BLOCKED = {
    // Its reads need a verified person, so it opens to the verification refusal (apps/customer/src/shared/verify-first.tsx).
    '/uc/withdraw/address': { heading: 'Withdrawal addresses', says: ['Verify your identity first'], verify: true },
    '/bank/ramps': { heading: 'Ramps', says: ['No payment provider is connected.'] },
    // It waits for the person to hold an asset, and names the one step that fills it (features/money/transfer-depth-copy.ts).
    '/bank/analytics': {
      heading: 'Analytics',
      says: ['Nothing to analyse yet', 'Once you hold an asset, the money in and out of it shows here by category and by day.'],
    },
    '/bank/business': {
      heading: 'Business approvals',
      says: ['Accounts for a registered company need business verification, which isn’t offered.'],
    },
    '/trade/options': { heading: 'Options', says: ['The rule for which asset settles an option is not published.'] },
    '/trade/copy': { heading: 'Copy trading', says: ['Verify your identity first'], verify: true },
    '/otc': {
      heading: 'Quote desk',
      says: ['Verify your identity first', 'The desk status couldn’t be read, so the desk is treated as closed.'],
      verify: true,
    },
    // Routing, arbitrage and market making are blocked, each on an authorised venue submit port (screens/trade/execution).
    '/execution': { heading: 'Execution', tab: 'Routing', table: 'Capabilities', says: ['Blocked', 'venue submit port'] },
    // Nothing in Algo dev trades live: every figure is a simulation (features/quant/algo-copy.ts).
    '/quant': {
      heading: 'Algo dev',
      says: ['Nothing here trades live.', 'Simulated only. Every figure here is a simulation, never live performance.'],
    },
    '/quant/editor': { heading: 'Code editor', says: ['The engines behind these rooms are not built in this build.'] },
  };
  const blockedRow = (href) =>
    features.find(
      (feature) =>
        feature.status === 'blocked' && feature.paths.some((pattern) => pattern === href || matchPath(pattern, href) !== undefined),
    );
  // The table is every Advanced row the registry marks blocked, and only those.
  expect(
    advanced
      .map(({ href }) => href.split('?')[0])
      .filter((href) => blockedRow(href))
      .sort(),
    'the blocked Advanced rows',
  ).toEqual(Object.keys(BLOCKED).sort());
  for (const { href, title } of every) {
    expect(title, `${href} has a title in its row`).not.toBe('');
    await page.goto(href);
    await expect(page, `${href} by address`).toHaveURL(new RegExp(`${escape(href.split('?')[0])}(\\?|$)`));
    const heading = page.locator('main h1').first();
    await expect(heading, `${href} opens a room of its own`).toBeVisible();
    await expect(heading, `${href} opens a room of its own`).not.toHaveText(/page not found/i);
    await expect(page.locator('main'), `${href}: never "coming soon"`).not.toContainText(/coming soon/i);
  }
  for (const room of every.map(({ href }) => roomOf(href)).filter((room) => !unsearchable(room))) {
    await page.goto('/home');
    const panel = await settledSearch(page, room.title);
    const row = searchGroup(panel, 'Pages')
      .getByRole('option')
      .filter({ has: page.getByText(room.title, { exact: true }) })
      .first();
    await expect(row, `${room.title} (${room.path}) offered by search`).toBeVisible();
    await row.click();
    await expect(page, `${room.title} opens ${room.path} from search`).toHaveURL(new RegExp(`${escape(room.path)}(\\?|$)`));
  }

  // Each blocked Advanced row, by its address, opens its own room and says what it waits for.
  for (const [href, { heading, says }] of Object.entries(BLOCKED).filter(([, room]) => !room.tab)) {
    await page.goto(href);
    await expect(page.locator('main h1').first(), `${href} opens its own room`).toHaveText(heading);
    for (const words of says)
      await expect(page.locator('main').getByText(words, { exact: false }).first(), `${href} says "${words}"`).toBeVisible();
  }
  // A room that keeps its blocker on a tab of its own says it there, in the table named.
  for (const [href, { heading, says, tab, table }] of Object.entries(BLOCKED).filter(([, room]) => room.tab)) {
    await page.goto(href);
    await expect(page.locator('main h1').first(), `${href} opens its own room`).toHaveText(heading);
    await page.locator('main').getByRole('tab', { name: tab, exact: true }).click();
    const where = tableIn(page.locator('main'), table);
    for (const words of says)
      await expect(where.getByText(words, { exact: false }).first(), `${href} says "${words}" on ${tab}`).toBeVisible();
  }
  // Spending's one step that fills it: Add money, which opens Deposit.
  await page.goto('/bank/analytics');
  await expect(
    page.locator('main a[href="/uc/recharge"]').filter({ hasText: 'Add money' }).first(),
    '/bank/analytics names the step it waits for',
  ).toBeVisible();
  // The rooms that wait for a verified person say so in the verification refusal itself.
  for (const href of Object.keys(BLOCKED).filter((path) => BLOCKED[path].verify)) {
    await page.goto(href);
    await expect(page.locator('main [data-refusal="verify"]').first(), `${href} names verification as what it waits for`).toBeVisible();
  }

  // Rooms Trade's dropdown no longer lists stay reachable by address and by search. The trading account is a panel of the
  // workspace and the spot desk opens from its market, so search finds them by the workspace and by the market.
  const LEFT_THE_MENU = [
    ['/trade', 'Markets'],
    ['/trade/futures', 'Futures'],
    ['/trade/futures?open=account', 'Futures'],
    ['/trade/spot/BTC-USDT', 'BTC/USDT'],
  ];
  for (const [href, name] of LEFT_THE_MENU) {
    await page.goto(href);
    await expect(page, `${href} by address`).toHaveURL(new RegExp(`${escape(href.split('?')[0])}(\\?|$)`));
    await expect(page.locator('main'), `${href} by address`).not.toBeEmpty();
    await page.goto('/home');
    const panel = await search(page, name);
    await expect(panel.getByRole('option', { name: new RegExp(`^${escape(name)}`) }).first(), `${name} (${href}) by search`).toBeVisible();
  }

  // On a phone the same five doors sit in the bottom bar, in the same order, More included.
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneBar = page.getByRole('navigation', { name: 'Customer doors on phone', exact: true });
  await expect(phoneBar.getByRole('link')).toHaveText(DOORS);
  await phoneBar.getByRole('link', { name: 'More', exact: true }).click();
  await expect(page).toHaveURL(/\/more$/);

  // Back on the computer, in Simple: the five doors, and Trade's dropdown open with its Advanced group under its heading. A
  // screen tall enough for Trade's every row: the menu scrolls on a shorter one, and the picture shows it whole.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto('/home');
  await expect(mainNav(page).getByTestId('tb-tab')).toHaveText(DOORS);
  const trade = await dropdown(page, 'Trade');
  expect(
    trade.filter((row) => row.advanced).map((row) => row.href),
    "Trade's Advanced group in Simple",
  ).toEqual(advancedOf('Trade'));
  await expect(
    mainNav(page).getByRole('group', { name: 'Trade', exact: true }).getByRole('list', { name: 'Advanced', exact: true }),
  ).toBeVisible();
  const tradeMenu = mainNav(page).getByRole('group', { name: 'Trade', exact: true });
  expect(await tradeMenu.evaluate((menu) => menu.scrollHeight <= menu.clientHeight), "Trade's every row shown, unscrolled").toBe(true);
  await expect(tradeMenu.getByRole('link').last(), "Trade's last row in full").toBeInViewport({ ratio: 1 });
  await stepPicture();
});

// #2's route table: the app's one list of rooms (apps/customer/src/app/navigation.ts), read here as the app reads it.
// A room is a page of its own when it is no alias, no parameter route, not hidden from search, not a founder desk and not
// one of the merchant portal's inner pages (reached from Merchant home; Merchant home and Business approvals are the way in).
// It is listed under its door, or under Web3, Account or Information for the rooms outside every door.
const ownPage = (room) =>
  !room.alias &&
  !room.hidden &&
  room.area !== 'team' &&
  !/[:*]/.test(room.path) &&
  (!room.business || room.path === '/pay/merchant' || room.path === '/bank/business') &&
  !isHiddenPath(room.path);
const groupOf = (room) =>
  room.area === 'public' ? 'Information' : room.area === 'web3' ? 'Web3' : room.area === 'person' ? 'Account' : room.door;
// What each Web3 tile's blocker words mean, and where its room lists that blocker in full: the room tab and the action.
const WEB3 = [
  {
    href: '/dex',
    name: 'DEX',
    words: { 'nothing submits trades': ['/dex', 'swap', 'no_execution_path'], 'not audited': ['/dex', 'swap', 'not_audited'] },
  },
  {
    href: '/chain',
    name: 'Chain',
    words: {
      'no chain service': ['/chain/validators', 'stake', 'no_chain_service'],
      'not audited': ['/chain/validators', 'stake', 'not_audited'],
    },
  },
  {
    href: '/protocol',
    name: 'Protocol',
    words: {
      'not audited': ['/protocol', 'smartAccount', 'not_audited'],
      'no bridge service': ['/protocol/rails', 'bridge', 'no_bridge_service'],
    },
  },
];

test(`${J} #2 More and All services list every room from the one route table, with /chain, /dex and /protocol under Web3 and their blockers`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  await signIn(page, who);
  await page.goto('/more');
  const main = page.locator('main');
  await expect(main.getByRole('heading', { level: 1, name: 'More', exact: true })).toBeVisible();

  // All services: one link for every room of the route table that is a page of its own, under its group, and nothing else.
  const index = main.locator('section[aria-labelledby="more-all-services"]');
  await expect(index.getByRole('heading', { name: 'All services', exact: true })).toBeVisible();
  const expected = new Map();
  for (const room of rooms.filter(ownPage)) {
    const group = groupOf(room);
    if (!group) throw new Error(`${room.path} has no door or area group`);
    if (![...expected.values()].some((paths) => paths.includes(room.path)))
      expected.set(group, [...(expected.get(group) ?? []), room.path]);
  }
  expect([...expected.values()].flat().length, 'rooms in the route table that are pages of their own').toBeGreaterThan(100);
  const shown = await index.locator('section[aria-labelledby^="more-index-"]').evaluateAll((groups) =>
    groups.map((group) => ({
      id: group.getAttribute('aria-labelledby').replace('more-index-', ''),
      links: [...group.querySelectorAll('a')].map((link) => ({ href: link.getAttribute('href'), text: link.textContent.trim() })),
    })),
  );
  expect(shown.map((group) => group.id).sort(), 'the groups').toEqual([...expected.keys()].sort());
  for (const group of shown) {
    expect(group.links.map((link) => link.href).sort(), `${group.id}: a link for every room, and only those`).toEqual(
      [...expected.get(group.id)].sort(),
    );
    for (const link of group.links) expect(link.text, `${link.href} is named`).not.toBe('');
  }

  // No hand-edited list: the index follows the route table, so rooms with no More tile are listed all the same. A room added
  // to the table is in `expected` on the next run and must show here, with no tile edit.
  const tiles = new Set(await main.getByTestId('more-tile').evaluateAll((links) => links.map((link) => link.getAttribute('href'))));
  const untiled = [...expected.values()].flat().filter((path) => !tiles.has(path));
  expect(untiled.length, 'rooms listed with no tile of their own').toBeGreaterThan(50);
  for (const path of untiled) await expect(index.locator(`a[href="${path}"]`), `${path} listed without a tile`).toHaveCount(1);

  // Web3: /dex, /chain and /protocol are tiles in the Web3 section, each naming its blockers, and are listed under Web3.
  const web3 = main.locator('section[aria-labelledby="more-web3"]');
  await expect(web3.getByRole('heading', { name: 'Web3', exact: true })).toBeVisible();
  const web3Index = index.locator('section[aria-labelledby="more-index-Web3"]');
  for (const { href, name, words } of WEB3) {
    const tile = web3.locator(`a[href="${href}"]`);
    await expect(tile, `${href} tile under Web3`).toHaveCount(1);
    await expect(tile.getByTestId('more-tile__title')).toHaveText(name);
    const line = tile.getByTestId('more-tile__line');
    await expect(line, `${href} names its blockers`).toHaveText(`Blocked: ${Object.keys(words).join(' · ')}`);
    expect(await line.evaluate((node) => node.scrollWidth <= node.clientWidth), `${href}'s blockers are read whole`).toBe(true);
    await expect(web3Index.locator(`a[href="${href}"]`), `${href} listed under Web3`).toHaveText(name);
  }
  await expect(index.getByRole('link', { name: 'chain', exact: true })).toHaveCount(0);

  // Each blocker a tile names is one its room lists in full, for the room's own action.
  for (const { href, words } of WEB3) {
    for (const [word, [at, action, code]] of Object.entries(words)) {
      await page.goto(at);
      const row = page.locator(`main [data-action="${action}"]`);
      await expect(row.getByRole('button').first(), `${href}: ${action} is refused`).toBeDisabled();
      await row.locator('summary').click();
      await expect(row.locator(`[data-blocker="${code}"]`).first(), `${href} "${word}": its room lists ${code}`).toBeVisible();
    }
  }

  // A tile opens its room, which is all there with honest labels: never INTACHAIN, never "coming soon".
  await page.goto('/more');
  await expect(web3.locator('a[href="/chain"]').getByTestId('more-tile__line')).toHaveText(
    `Blocked: ${Object.keys(WEB3[1].words).join(' · ')}`,
  );
  await expect(index.getByRole('heading', { name: 'All services', exact: true })).toBeVisible();
  await stepPicture();
  await web3.locator('a[href="/chain"]').click();
  await expect(page).toHaveURL(/\/chain$/);
  await expect(page.locator('main h1')).toHaveText('Chain');
  await expect(page.locator('main')).toContainText('Not INTACHAIN · not audited');
  await expect(page.locator('main')).not.toContainText(/coming soon/i);
});

test(`${J} #3 typing "earn" in the header search shows Money > Earn with its path, and Enter opens /bank/earn`, async ({
  page,
  stepPicture,
}) => {
  await signIn(page, who);
  await page.goto('/home');
  const panel = await search(page, 'earn');
  const row = panel.getByRole('option').filter({ hasText: 'Money > Earn' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Earn');
  // The first page row is Earn; Enter opens the active row.
  await expect(panel.getByRole('option').first()).toContainText('Earn');
  await stepPicture();
  await page.getByRole('combobox', { name: 'Search markets', exact: true }).press('Enter');
  await expect(page).toHaveURL(/\/bank\/earn/);
});

test(`${J} #4 typing "chain" lists the parked room with the words that it opens to its blockers, and it opens /chain`, async ({
  page,
  stepPicture,
}) => {
  await signIn(page, who);
  await page.goto('/home');
  const panel = await search(page, 'chain');
  const row = panel.getByRole('option').filter({ hasText: 'More > Chain' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Opens to its blockers');
  // The first row is Chain; Enter opens the active row.
  await expect(panel.getByRole('option').first()).toContainText('More > Chain');
  await stepPicture();
  await page.getByRole('combobox', { name: 'Search markets', exact: true }).press('Enter');
  await expect(page).toHaveURL(/\/chain$/);
  // /chain names what it waits for: it is not INTACHAIN and not audited, and it is never "coming soon".
  await expect(page.locator('main h1')).toHaveText('Chain');
  await expect(page.locator('main')).toContainText('Not INTACHAIN · not audited');
  await expect(page.locator('main')).not.toContainText(/coming soon/i);
});

/** One authenticated call through Edge as `who`; the answer's data, or an error naming the refusal. */
async function call(route, token, body) {
  const res = await fetch(`${EDGE}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin: ORIGIN,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (!res.ok || !json?.result) throw new Error(`${route} refused: ${res.status} ${text.slice(0, 300)}`);
  return json.result.data;
}

// #5's Business-only rooms: the route table's rooms marked `business` that a search can offer, Merchant home aside.
const businessOnly = rooms.filter(
  (room) =>
    room.business &&
    room.path !== '/pay/merchant' &&
    !room.alias &&
    !room.hidden &&
    room.area !== 'team' &&
    !/[:*]/.test(room.path) &&
    !isHiddenPath(room.path),
);

test(`${J} #5 in Business mode a merchant payment id finds the payment and opens it; in Personal mode Business-only rooms are absent from search`, async ({
  browser,
  page,
  stepPicture,
}) => {
  test.setTimeout(900_000);
  // Personal: no Business-only room is offered. Every one is searched by its own title: the route table's Business rooms
  // a search can offer at all (no alias, detail route, hidden page or founder desk). Merchant home is left out: it is not
  // Business-only, it is how a Personal account finds the merchant set-up (navigation.ts searchRooms).
  expect(businessOnly.length, 'the route table has Business-only rooms to search for').toBeGreaterThan(20);
  await signIn(page, who);
  await page.goto('/home');
  for (const room of businessOnly) {
    const personal = await settledSearch(page, room.title);
    await expect(pageRow(personal, room), `${room.path} is absent in Personal`).toHaveCount(0);
  }

  // Business: a verified TEST merchant takes one TEST card payment, and its owner, in a browser of its own, switches to a
  // TEST business profile.
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  try {
    const owner = await context.newPage();
    const person = await businessReadyPerson(owner, 'nav7', '/pay/onboarding');
    const merchantId = await openBusiness(owner, person, `TEST Search ${RUN}`);
    await verifiedBusiness(owner, person, merchantId);
    const { code, step } = await nextCode(person.totp, person.secret, person.step);
    person.step = step;
    const login = await call('/api/identity/trpc/auth.login', null, {
      deviceKey: DEVICE_KEY,
      identifier: person.email,
      password: person.password,
      totpCode: code,
    });
    const payment = await call('/api/pay/trpc/payment.create', login.accessToken, {
      requestId: uuidOf(`${J}:payment:${RUN}`),
      merchantId,
      amount: '12.00',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      customerRef: `TEST-${RUN}`,
      metadata: { reference: `${J}-${RUN}` },
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await call('/api/bank/trpc/business.create', login.accessToken, {
      accountId: uuidOf(`${J}:business:${RUN}`),
      name: `TEST Search ${RUN}`,
      assetId: 'USDT',
      spendThreshold: '10',
    });
    await owner.goto('/home');
    await owner.getByRole('button', { name: 'Account menu', exact: true }).click();
    await owner
      .getByTestId('profile-business')
      .filter({ hasText: `TEST Search ${RUN}` })
      .click();
    await expect(owner).toHaveURL(/\/pay\/merchant/);
    // The merchant portal has no header search; Home does, and the profile stays Business.
    await owner.goto('/home');

    // The same searches in Business offer every one of those rooms, so their absence above was the mode's doing, and the
    // payment is found by its id and opens its record.
    for (const room of businessOnly) {
      const business = await settledSearch(owner, room.title);
      await expect(pageRow(business, room), `${room.path} is offered in Business`).toBeVisible();
    }
    const found = await search(owner, payment.id);
    const row = searchGroup(found, 'Payments').getByRole('option').filter({ hasText: payment.id });
    await expect(row).toBeVisible();
    await stepPicture(owner);
    await row.click();
    await expect(owner).toHaveURL(new RegExp(payment.id));
    // It opens that payment's own record: its id and its TEST amount.
    await expect(owner.locator('main')).toContainText(payment.id);
    await expect(owner.locator('main')).toContainText('12.00');
  } finally {
    await context.close();
  }
});
