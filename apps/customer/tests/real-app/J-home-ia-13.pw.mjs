// World: stack
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { nextCode } from './identity-factors.mjs';
import { businessReadyPerson, openBusiness, uuidOf, verifiedBusiness } from './merchant.mjs';
import { api, DEVICE_KEY, EDGE, ORIGIN } from './stack.mjs';
import { pageRow, search, searchGroup, settledSearch } from './header-search.mjs';
import { rooms } from '../../src/app/navigation.ts';
import { blockedFeatureFor, isHiddenPath } from '../../src/app/feature-registry.ts';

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

test(`${J} #1 each parked or blocked room's name in the header search finds it and opens it to its blocker; /bank is its own Overview, not Money; every room is reachable by address`, async ({
  browser,
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  // The rooms the old top bar's dropdowns listed, before the four tabs: each is still a room, reached by its address and by
  // search.
  const ROOMS = [
    '/money',
    '/uc/recharge',
    '/uc/withdraw',
    '/bank/transfers',
    '/bank/spaces',
    '/bank/cards',
    '/bank/earn',
    '/bank/loans',
    '/money/activity',
    '/money/pnl',
    '/uc/withdraw/address',
    '/bank/ramps',
    '/bank/analytics',
    '/bank/business',
    '/trade',
    '/trade/futures',
    '/trade/buy',
    '/trade/convert',
    '/trade/orders',
    '/trade/positions',
    '/trade/journal',
    '/trade/risk/rules',
    '/trade/margin',
    '/trade/options',
    '/trade/copy',
    '/trade/bots',
    '/otc',
    '/execution',
    '/quant',
    '/quant/editor',
    '/pay/send',
    '/pay/receive',
    '/pay/request',
    '/pay/bills',
    '/pay/global',
    '/p2p',
    '/pay/merchant',
    '/academy',
    '/more',
    '/support',
    '/view',
  ];
  // The blocked rooms, each with the registry row its note carries. Which rooms are blocked is written here, not read
  // from the registry the app reads, so a room the registry stops marking blocked fails this step.
  const BLOCKED = {
    '/uc/withdraw': 'withdraw',
    '/uc/withdraw/address': 'withdraw',
    '/bank/ramps': 'bank-ramps',
    '/bank/analytics': 'bank-analytics',
    '/bank/business': 'bank-business',
    '/trade/options': 'margin-futures-options',
    '/trade/copy': 'copy',
    '/otc': 'execution-quote',
    '/execution': 'execution-quote',
    '/quant': 'quant',
    '/quant/editor': 'quant',
    '/pay/request': 'request-bills-global',
    '/pay/bills': 'request-bills-global',
    '/pay/global': 'request-bills-global',
  };
  expect(
    ROOMS.filter((href) => blockedFeatureFor(href)?.waitsFor).sort(),
    'every room that waits for something is named here with its blocker, and no other is',
  ).toEqual(Object.keys(BLOCKED).sort());
  // A Business-only room (Business approvals, /bank/business) is absent from search in Personal mode, as #5 says; its
  // name is typed in Business mode, by a TEST person with a business, after the rest.
  const BUSINESS_ONLY = new Set(['/bank/business']);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blocker =
    (on = page) =>
    () =>
      on.evaluate(() => {
        const note = document.querySelector('main [data-room-blocker]');
        return note ? { id: note.getAttribute('data-room-blocker'), text: note.textContent } : null;
      });
  // By its name in the header search: titles are unique among these rooms, so the option with this exact title is this
  // room's; choosing it opens the room, a blocked one to its blocker.
  const opensBySearch = async (on, href) => {
    const { title } = rooms.find((candidate) => candidate.path === href);
    await on.goto('/home');
    const panel = await search(on, title);
    const option = panel
      .getByRole('option')
      .filter({ has: on.getByText(title, { exact: true }) })
      .first();
    await expect(option, `${title} (${href}) by search`).toBeVisible();
    await option.click();
    await expect(on, `${title} (${href}) by search opens it`).toHaveURL(new RegExp(`${escape(href)}(\\?|$)`));
    if (BLOCKED[href])
      await expect
        .poll(blocker(on), { message: `${href} from search opens to its blocker` })
        .toEqual({ id: BLOCKED[href], text: `Waits for: ${blockedFeatureFor(href).waitsFor}` });
  };
  await signIn(page, who);

  // /bank opens the Bank's own overview and stays there: not the Money page.
  await page.goto('/bank');
  await expect(page).toHaveURL(/\/bank$/);
  await expect(page.locator('main h1').first()).toHaveText('Bank');
  await expect(page.locator('main [data-template="overview"]').first()).toBeVisible();
  const bankRooms = page.getByRole('navigation', { name: 'Bank rooms', exact: true });
  await expect(bankRooms.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('href', '/bank');
  await page.goto('/money');
  await expect(page).toHaveURL(/\/money$/);
  await expect(page.locator('main h1').first()).not.toHaveText('Bank');
  await expect(page.getByRole('navigation', { name: 'Bank rooms', exact: true })).toHaveCount(0);

  for (const href of ROOMS) {
    const room = rooms.find((candidate) => candidate.path === href);
    expect(room, `${href} is a room of the route table`).toBeTruthy();
    // By its address.
    await page.goto(href);
    await expect(page, `${href} by address`).toHaveURL(new RegExp(`${escape(href)}(\\?|$)`));
    await expect(page.locator('main'), `${href} by address`).not.toBeEmpty();
    const id = BLOCKED[href] ?? null;
    const row = id ? blockedFeatureFor(href) : null;
    if (id) {
      expect(row?.id, `${href}'s registry row`).toBe(id);
      // Customer words, not an internal code.
      expect(row?.waitsFor ?? '', `${href} says what it waits for in words`).toMatch(/^[^_]{12,}$/);
      await expect.poll(blocker(), { message: `${href} opens to its blocker` }).toEqual({ id, text: `Waits for: ${row.waitsFor}` });
    } else await expect.poll(blocker(), { message: `${href} is not blocked` }).toBeNull();
    if (!BUSINESS_ONLY.has(href)) await opensBySearch(page, href);
  }

  // Business mode: a verified TEST person with a TEST business account at the bank picks it in the account menu.
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  try {
    const business = await context.newPage();
    const owner = await signUp(business, 'nav1');
    await verify(business, owner);
    const name = `TEST Rooms ${RUN}`;
    const opened = await (
      await api(owner)
    ).post('/api/bank/trpc/business.create', {
      accountId: uuidOf(`${J}:business-rooms:${RUN}`),
      name,
      assetId: 'USDT',
      spendThreshold: '10',
    });
    expect(opened.status, `business.create: ${JSON.stringify(opened.body).slice(0, 300)}`).toBe(200);
    await signIn(business, owner);
    await business.goto('/home');
    await business.getByRole('button', { name: 'Account menu', exact: true }).click();
    await business.getByTestId('profile-business').filter({ hasText: name }).click();
    await expect(business).toHaveURL(/\/pay\/merchant/);
    for (const href of BUSINESS_ONLY) await opensBySearch(business, href);
  } finally {
    await context.close();
  }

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

  // The step's picture: a blocked room found by its name, its row in the search with where it lives.
  await page.goto('/home');
  const panel = await search(page, rooms.find((room) => room.path === '/quant')?.title ?? 'Algo');
  await expect(panel.getByRole('option').first()).toBeVisible();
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
    const row = searchGroup(found, 'Your activity').getByRole('option').filter({ hasText: payment.id });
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
