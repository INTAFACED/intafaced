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
    '/pay/send',
    '/pay/receive',
    '/pay/request',
    '/pay/bills',
    '/pay/global',
    '/p2p',
    '/pay/merchant',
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
  const panel = await search(page, rooms.find((room) => room.path === '/pay/request').title);
  await expect(panel.getByRole('option').first()).toBeVisible();
  await stepPicture();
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
