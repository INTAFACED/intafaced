// World: restart
import { test, expect } from './journey.mjs';
import { tableIn, bodyRows } from './tables.mjs';
import { tool } from './stack.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// J-developer-01, in the running app (docs/roadmap/journeys.json): a signed-out developer reads the portal at /developers
// and finds where to start. One test per step, titled "J-developer-01 #<n>". Nothing here needs an account or money.
// The stack's banner also carries role=status, so a page's own status is found inside main.
const J = 'J-developer-01';

test.describe.configure({ mode: 'default' });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const AUDIENCES = ['Exchange API', 'Institutional', 'Embedded', 'Broker', 'Best practice'];
/** Who may use each audience's sections, as the portal states it. */
const ACCESS = {
  'Exchange API':
    'Public market data needs no key. Your own orders, balances and positions need a key from your signed-in account, and a key does only what its permissions allow. Withdrawals are never reachable with a key.',
  Institutional:
    'FIX sessions are not opened from this portal: FIX access is waiting on onboarding and session policy. The connectivity options say what is available today.',
  Embedded: 'For merchant accounts: payment keys and webhooks are made inside the merchant portal, and sandboxes in the developer sandbox.',
  Broker: 'A registered app acts for a person only after that person consents to the permissions it asks for.',
  'Best practice': 'Open to everyone: reading these pages needs no account.',
};

/**
 * The floor: every section this build lists, by audience, with the plain-language blocker and roadmap slice an unbuilt
 * one waits for (null when it has a page). The portal's index may add sections; it may never drop one of these or lose
 * a blocker.
 */
const FLOOR = {
  'Exchange API': {
    Permissions: null,
    Authentication: null,
    'REST conventions': null,
    'API reference': null,
    'WebSocket streams': null,
    'Rate limits': null,
    Errors: null,
    'Order types': null,
    'Bot policy': null,
    Idempotency: null,
    Versioning: { blocker: 'the API versioning guide', slice: 'DV-versioning-01' },
    Changelog: null,
    'Market data terms': null,
  },
  Institutional: {
    Connectivity: null,
    FIX: { blocker: 'FIX onboarding and session policy', slice: 'DV-fix-01' },
    'Choosing a protocol': { blocker: 'the protocol comparison guide', slice: 'DV-websocket-01' },
  },
  Embedded: { Webhooks: null, Sandbox: null },
  Broker: { 'Registered apps': null },
  'Best practice': {
    Quickstart: null,
    Libraries: { blocker: 'official client libraries', slice: 'DV-tools-01' },
    'Command line': { blocker: 'the command-line tool', slice: 'DV-tools-02' },
    'Assistant tools': { blocker: 'assistant tools', slice: 'DV-tools-02' },
    'API explorer': null,
    'Machine-readable specs': null,
    'Developer support': null,
    'Service status': null,
  },
};

/**
 * The portal's own section list, read from the running app: /developers/index.md, the markdown variant of the portal home,
 * which lists every section under its audience as `- <title>: <target>`, the target being its page here
 * (`/developers/<id>`), the page it is published at, or `Not published — waiting on <blocker>`.
 */
async function portalSections(page) {
  const response = await page.request.get('/developers/index.md');
  expect(response.status(), await response.text()).toBe(200);
  const audiences = new Map();
  let current = null;
  for (const line of (await response.text()).split('\n')) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) current = AUDIENCES.includes(heading[1]) ? heading[1] : null;
    if (current && !audiences.has(current)) audiences.set(current, { access: null, sections: [] });
    if (!current) continue;
    const entry = /^- (.+?): (.+)$/.exec(line);
    if (entry) {
      const [, title, target] = entry;
      const waits = /^Not published — waiting on (.+)$/.exec(target);
      audiences.get(current).sections.push({ title, href: waits ? null : target, blocker: waits ? waits[1] : null });
    } else if (line && !heading && !audiences.get(current).access) audiences.get(current).access = line;
  }
  return audiences;
}

const card = (page, name) => page.getByRole('region', { name, exact: true });

/** svc-trade's live route inventory, read from the running stack through the edge: `METHOD /path` per row. */
async function capabilities(page) {
  const response = await page.request.get('/api/v1/capabilities');
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

/** svc-ws's live stream inventory, read from the running stack through the Customer server's `/ws` upstream. */
async function streamInventory(page) {
  const response = await page.request.get('/ws/streams');
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).streams;
}

/** The Customer server restarted with its WebSocket upstream blank, or back on the stack's svc-ws. */
function wsUpstream(on) {
  const before = process.env.LOCAL_STACK_WS_UPSTREAM;
  if (on) delete process.env.LOCAL_STACK_WS_UPSTREAM;
  else process.env.LOCAL_STACK_WS_UPSTREAM = 'off';
  try {
    tool('local-test-stack.mjs', 'restart', 'customer');
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_WS_UPSTREAM;
    else process.env.LOCAL_STACK_WS_UPSTREAM = before;
  }
}

/** svc-trade's published developer values (`hosts`, `regional-rule` or `data-terms`), read through the edge the way the page reads them. */
async function published(page, kind) {
  const response = await page.request.get(`/api/trade/developer-portal/${kind}`);
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

/** The one refusal svc-trade answers while that developer value is blank. */
async function refusedBlank(page, kind, code) {
  const response = await page.request.get(`/api/trade/developer-portal/${kind}`);
  expect(response.status(), await response.text()).toBe(503);
  expect((await response.json()).code).toBe(code);
}

/**
 * Restart svc-trade with one developer value blank (`HOSTS`, `REGIONAL_RULE` or `DATA_TERMS`), or with every TEST value
 * back (null).
 * tooling/scripts/local-stack-services/trade.mjs leaves a value out when `LOCAL_STACK_TRADE_DEVELOPER_<name>=off`.
 */
function tradeDeveloperValues(blank, { regionalHosts = false } = {}) {
  const names = ['HOSTS', 'REGIONAL_RULE', 'DATA_TERMS'].map((name) => `LOCAL_STACK_TRADE_DEVELOPER_${name}`);
  const before = names.map((name) => process.env[name]);
  for (const name of names) delete process.env[name];
  if (blank) process.env[`LOCAL_STACK_TRADE_DEVELOPER_${blank}`] = 'off';
  // The stack's TEST regional hosts (local-stack-services/trade.mjs developerHosts), which the profile leaves out.
  if (regionalHosts) process.env.LOCAL_STACK_TRADE_DEVELOPER_HOSTS = 'regional';
  try {
    tool('local-test-stack.mjs', 'restart', 'trade');
  } finally {
    names.forEach((name, index) => (before[index] === undefined ? delete process.env[name] : (process.env[name] = before[index])));
  }
}

const PROTOCOL_NAMES = { rest: 'REST', websocket: 'WebSocket', fix: 'FIX' };
const ENVIRONMENT_NAMES = { production: 'Production', sandbox: 'Sandbox', regional: 'Regional' };

async function liveInventory(page) {
  const { routes } = await capabilities(page);
  expect(routes.length).toBeGreaterThan(10);
  return routes.map((route) => `${route.method} ${route.path}`);
}

/**
 * svc-trade's own route inventory, GET /api/v1/routes, read from the running stack through the edge: every /api/v1
 * route its router mounted, each with the access and scopes declared where the route is registered.
 */
async function routeInventory(page) {
  const response = await page.request.get('/api/v1/routes');
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).routes;
}

/** A route path with each `:param` filled, so a signed-out call reaches the route's own handler. */
const concrete = (path) => path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');

/** A section the portal publishes outside its own pages (/developers and below), in another area of the app. */
const inAnotherArea = (section) => Boolean(section.href) && !/^\/developers(\/|$)/.test(section.href);

const readDownload = async (download) => Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8');

test(`${J} #1 opens /developers: sections per audience with an access statement each, no section hidden, and an unbuilt section names its blocker`, async ({
  page,
  stepPicture,
}) => {
  const portal = await portalSections(page);
  // The portal's own list has every audience, each with its sections.
  expect([...portal.keys()]).toEqual(AUDIENCES);
  // None of the floor's sections is dropped, and each unbuilt one still waits for its named blocker.
  for (const audience of AUDIENCES) {
    const listed = Object.fromEntries(portal.get(audience).sections.map((section) => [section.title, section.blocker]));
    for (const [title, expected] of Object.entries(FLOOR[audience]))
      expect(listed[title], `${audience}: ${title}`).toBe(expected ? expected.blocker : null);
  }
  const all = [...portal.values()].flatMap((audience) => audience.sections);
  expect(new Set(all.map((section) => section.title)).size).toBe(all.length);

  // The home is the drawn screen; every section, with who may use it, is one press away.
  await page.goto('/developers');
  await page.getByRole('main').getByRole('link', { name: 'Your own orders need a key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All developer sections', level: 2, exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Developers', level: 1, exact: true })).toBeVisible();
  await expect(card(page, 'Who gets access')).toContainText(
    'Access follows your account and the permissions on your API key. No separate access tiers are published.',
  );

  for (const audience of AUDIENCES) {
    const region = card(page, audience);
    const { access, sections } = portal.get(audience);
    // Sections per audience, with an access statement each: the card states who may use it, the same words as the portal's index.
    await expect(region.getByRole('heading', { name: audience, level: 2 })).toBeVisible();
    expect(access).toBe(ACCESS[audience]);
    await expect(region.getByTestId('developers-access')).toBeVisible();
    await expect(region.getByTestId('developers-access')).toHaveText(ACCESS[audience]);
    // No section hidden: the card lists exactly the portal's sections for this audience, each once, with its state.
    await expect(region.getByRole('listitem')).toHaveCount(sections.length);
    for (const section of sections) {
      const link = region.getByRole('link', { name: section.title, exact: true });
      await expect(link, section.title).toHaveCount(1);
      await expect(link, section.title).toBeVisible();
      section.route = await link.getAttribute('href');
      const item = region.getByRole('listitem').filter({ has: page.getByRole('link', { name: section.title, exact: true }) });
      await expect(item, section.title).toBeVisible();
      // Its state: the blocker it waits on; published, when its page is elsewhere; else a local portal page.
      if (section.blocker) {
        section.waitsFor = await item.getAttribute('data-waits-for');
        await expect(item, section.title).toHaveAttribute('data-section-state', 'waiting');
        await expect(item, section.title).toContainText(`Not published — waiting on ${section.blocker}`);
      } else if (section.href !== section.route) {
        await expect(item, section.title).toHaveAttribute('data-section-state', 'published');
        await expect(item, section.title).toContainText('Published');
      } else {
        await expect(item, section.title).toHaveAttribute('data-section-state', /^(page|published)$/);
      }
    }
  }

  // The step's screen is the portal with every audience's sections: its picture is taken here, before the step opens
  // each section.
  await stepPicture();

  // Each section opens as itself. A section not yet built shows its named blocker and links to a real slice id.
  const sliceIds = new Set(JSON.parse(readFileSync(path.join(ROOT, 'docs/roadmap/slices.json'), 'utf8')).map((slice) => slice.id));
  for (const section of all) {
    await page.goto(section.route);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading').first(), section.title).toBeVisible();
    await expect(page.getByRole('heading', { name: /No such (developer )?page/ }), section.title).toHaveCount(0);
    if (section.blocker) {
      expect(sliceIds.has(section.waitsFor), `${section.title} waits for ${section.waitsFor}`).toBe(true);
      await expect(main.getByRole('heading', { name: section.title, level: 1 })).toBeVisible();
      await expect(main.getByRole('status'), section.title).toHaveAttribute('data-waits-for', section.waitsFor);
      await expect(main.getByRole('status'), section.title).toHaveText(
        `No page is published for this section. It is waiting on ${section.blocker}.`,
      );
    } else if (section.href !== section.route) {
      // A section published elsewhere links to that page, and the page opens as itself. One published in another area
      // opens in the next test.
      await expect(main.getByRole('link', { name: /Open the published page/ }), section.title).toHaveAttribute('href', section.href);
      if (!inAnotherArea(section)) {
        await page.goto(section.href);
        await expect(page.getByRole('main').getByRole('heading').first(), section.href).toBeVisible();
        await expect(page.getByRole('heading', { name: /No such (developer )?page/ }), section.href).toHaveCount(0);
      }
    }
  }
});

// Not a step: the pages the portal's sections are published at in another area (the webhooks guide in Pay, the card API in
// the business bank) open as themselves. Step #1 is the portal (/developers and its own section pages, which the beta
// serves); those areas are rooms the beta hides, so a step that opened them would never count as proven there.
test(`${J}: every section the portal publishes in another area opens there as itself`, async ({ page }) => {
  const elsewhere = [...(await portalSections(page)).values()].flatMap((audience) => audience.sections).filter(inAnotherArea);
  // The portal publishes some sections outside itself; an empty list would leave this test checking nothing.
  expect(elsewhere.length).toBeGreaterThan(0);
  for (const section of elsewhere) {
    await page.goto(section.href);
    await expect(page.getByRole('main').getByRole('heading').first(), section.href).toBeVisible();
    await expect(page.getByRole('heading', { name: /No such (developer )?page/ }), section.href).toHaveCount(0);
  }
});

test(`${J} #2 opens the base-URL table: one row per protocol, environment and region, an unset host reads "host not set", and the regional rule waits for the owner`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto('/developers');
  await page.getByRole('navigation', { name: 'Contents', exact: true }).getByRole('link', { name: 'Base addresses', exact: true }).click();
  await expect(page).toHaveURL(/\/developers\/hosts$/);
  // The address opens Developers at its Base addresses part (beta blueprint fold), focus on the part's heading.
  await expect(page.getByRole('heading', { name: 'Developers', level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Base addresses', level: 2, exact: true })).toBeFocused();
  const rows = bodyRows(page.getByRole('table'));
  await expect(rows).toHaveCount(9);
  const rowOf = (protocol, environment) =>
    rows.filter({ has: page.getByRole('cell', { name: PROTOCOL_NAMES[protocol], exact: true }) }).filter({
      has: page.getByRole('cell', { name: ENVIRONMENT_NAMES[environment], exact: true }),
    });
  // The stack's TEST hosts (tooling/profiles/test-owner-values/trade.json) publish production and sandbox and leave
  // regional out, so both kinds of row are on this page. Each set row shows the service's host exactly.
  const { hosts } = await published(page, 'hosts');
  expect(hosts.filter((row) => row.host === null).map((row) => `${row.protocol} ${row.environment}`)).toEqual([
    'rest regional',
    'websocket regional',
    'fix regional',
  ]);
  for (const { protocol, environment, host } of hosts.filter((row) => row.host !== null)) {
    const row = rowOf(protocol, environment);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-host-state', 'set');
    await expect(row.getByRole('code')).toHaveText(host);
  }
  // An unset host reads "host not set" and no address is guessed.
  for (const { protocol, environment } of hosts.filter((row) => row.host === null)) {
    const row = rowOf(protocol, environment);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-host-state', 'unset');
    await expect(row.getByRole('cell').nth(2)).toHaveText('host not set');
    await expect(row.getByRole('code')).toHaveCount(0);
  }
  // The regional host rule appears once the owner sets it: the stack's TEST rule is read back from svc-trade and the page
  // states exactly that text.
  const rule = page.getByTestId('developers-regional-rule');
  const { rule: publishedRule } = await published(page, 'regional-rule');
  expect(publishedRule).toMatch(/^TEST: /);
  await expect(rule).toHaveAttribute('data-rule-state', 'set');
  await expect(rule).toHaveText(publishedRule);

  // Until the owner sets it, svc-trade refuses with its one code and the page says the rule waits for the owner, with
  // that code and no rule text.
  try {
    tradeDeveloperValues('REGIONAL_RULE');
    await refusedBlank(page, 'regional-rule', 'trade.developer_regional_rule_unset');
    await page.reload();
    await expect(rule).toHaveAttribute('data-rule-state', 'unset');
    await expect(rule).toHaveAttribute('data-code', 'trade.developer_regional_rule_unset');
    await expect(rule).toHaveText('The regional host rule is stated here once the owner sets it.');
    await expect(rows).toHaveCount(9);
  } finally {
    tradeDeveloperValues(null);
  }
  await page.reload();
  await expect(rule).toHaveText(publishedRule);
});

test(`${J} #3 opens the connectivity options: internet and redundant endpoints with their hosts, a probe with offset and round trip, and colocation parked with the hardware notice`, async ({
  page,
}) => {
  // Four svc-trade restarts: hosts blank, back, regional hosts, back.
  test.setTimeout(300_000);
  await page.goto('/developers/connectivity');
  await expect(page.getByRole('heading', { name: 'Connectivity', level: 1, exact: true })).toBeVisible();
  const options = tableIn(page, 'Connectivity options');
  const OPTION_KEYS = { Internet: 'internet', 'Redundant endpoint': 'redundant', Colocation: 'colocation' };
  const endpoint = (option) => options.locator(`tbody tr[data-option="${OPTION_KEYS[option]}"]`);
  const endpointHosts = (option) => endpoint(option).getByRole('list', { name: option, exact: true }).getByRole('listitem');
  // Each endpoint names its host for every protocol, read back from svc-trade and compared exactly. The stack's TEST
  // hosts publish every production host, so Internet is Available with them; regional is left out, so the redundant
  // endpoint reads "host not set" for each protocol with no address written or guessed.
  const { hosts } = await published(page, 'hosts');
  const production = ['rest', 'websocket', 'fix'].map((protocol) =>
    hosts.find((row) => row.protocol === protocol && row.environment === 'production'),
  );
  expect(production.map((row) => row.host === null)).toEqual([false, false, false]);
  await expect(endpoint('Internet')).toHaveAttribute('data-option-state', 'available');
  await expect(endpoint('Internet').getByRole('cell').nth(0)).toHaveText('Available');
  await expect(endpointHosts('Internet')).toHaveCount(3);
  for (const [index, { protocol, host }] of production.entries()) {
    const item = endpointHosts('Internet').nth(index);
    await expect(item).toHaveAttribute('data-protocol', protocol);
    await expect(item).toHaveAttribute('data-host-state', 'set');
    await expect(item).toHaveText(`${PROTOCOL_NAMES[protocol]}: ${host}`);
    await expect(item.getByRole('code')).toHaveText(host);
  }
  const redundantUnset = async () => {
    await expect(endpointHosts('Redundant endpoint')).toHaveCount(3);
    for (const [index, protocol] of ['rest', 'websocket', 'fix'].entries()) {
      const item = endpointHosts('Redundant endpoint').nth(index);
      await expect(item).toHaveAttribute('data-protocol', protocol);
      await expect(item).toHaveAttribute('data-host-state', 'unset');
      await expect(item).toHaveText(`${PROTOCOL_NAMES[protocol]}: host not set`);
      await expect(item.getByRole('code')).toHaveCount(0);
    }
    await expect(endpoint('Redundant endpoint')).toHaveAttribute('data-option-state', 'host_unset');
    await expect(endpoint('Redundant endpoint')).not.toContainText('Available');
  };
  expect(hosts.filter((row) => row.environment === 'regional').map((row) => row.host)).toEqual([null, null, null]);
  await redundantUnset();
  await expect(page.getByTestId('developers-connectivity-unset')).toHaveCount(0);
  await expect(endpoint('Colocation')).toContainText('Parked');
  await expect(endpoint('Colocation')).toContainText(/hardware/i);

  // With the owner's hosts blank, svc-trade refuses with its one code, the page says so with that code, and both
  // endpoints read "host not set" for every protocol.
  try {
    tradeDeveloperValues('HOSTS');
    await refusedBlank(page, 'hosts', 'trade.developer_hosts_unset');
    await page.reload();
    await expect(page.getByTestId('developers-connectivity-unset')).toHaveAttribute('data-code', 'trade.developer_hosts_unset');
    await expect(page.getByTestId('developers-connectivity-unset')).toHaveText(
      'No API host is published yet, so every host reads host not set.',
    );
    await expect(endpoint('Internet')).toHaveAttribute('data-option-state', 'host_unset');
    await expect(endpointHosts('Internet')).toHaveText(['REST: host not set', 'WebSocket: host not set', 'FIX: host not set']);
    await expect(endpoint('Internet').getByRole('code')).toHaveCount(0);
    await expect(endpoint('Internet')).not.toContainText('Available');
    await redundantUnset();
  } finally {
    tradeDeveloperValues(null);
  }
  await page.reload();
  await expect(endpoint('Internet')).toHaveAttribute('data-option-state', 'available');

  // "redundant endpoints with their hosts": once the owner publishes the regional hosts, the redundant endpoint is
  // Available with each protocol's regional host, read back from svc-trade and shown exactly.
  try {
    tradeDeveloperValues(null, { regionalHosts: true });
    const { hosts: withRegional } = await published(page, 'hosts');
    const regional = ['rest', 'websocket', 'fix'].map((protocol) =>
      withRegional.find((row) => row.protocol === protocol && row.environment === 'regional'),
    );
    expect(regional.map((row) => typeof row?.host)).toEqual(['string', 'string', 'string']);
    await page.reload();
    await expect(endpoint('Redundant endpoint')).toHaveAttribute('data-option-state', 'available');
    await expect(endpoint('Redundant endpoint').getByRole('cell').nth(0)).toHaveText('Available');
    await expect(endpointHosts('Redundant endpoint')).toHaveCount(3);
    for (const [index, { protocol, host }] of regional.entries()) {
      const item = endpointHosts('Redundant endpoint').nth(index);
      await expect(item).toHaveAttribute('data-protocol', protocol);
      await expect(item).toHaveAttribute('data-host-state', 'set');
      await expect(item).toHaveText(`${PROTOCOL_NAMES[protocol]}: ${host}`);
      await expect(item.getByRole('code')).toHaveText(host);
    }
    // The internet endpoint keeps its production hosts beside it.
    await expect(endpointHosts('Internet').getByRole('code')).toHaveText(production.map((row) => row.host));
  } finally {
    tradeDeveloperValues(null);
  }
  await page.reload();
  await redundantUnset();

  await page.getByRole('button', { name: 'Check my clock', exact: true }).click();
  const probe = page.getByTestId('developers-time-probe');
  await expect(probe).toContainText(/Offset\s*-?\d+ ms/);
  await expect(probe).toContainText(/Round trip\s*\d+ ms/);
});

test(`${J} #4 reads the REST conventions and the trading API reference index: URLs, JSON, UTC times, UUIDs and symbol formats; every public endpoint and stream under its product`, async ({
  page,
}) => {
  await page.goto('/developers/rest');
  await expect(page.getByRole('heading', { name: 'REST conventions', level: 1, exact: true })).toBeVisible();
  const body = page.getByRole('main');
  // Each convention is stated whole, not only named: what a URL holds, the JSON encoding, what a time is, what an id is,
  // and that money is a decimal string.
  for (const rule of [
    'Resource addresses live under /api/v1 and name what they hold: /api/v1/orders, /api/v1/orders/:id, /api/v1/ticker/:symbol.',
    'Requests and answers are JSON, in UTF-8, sent as application/json.',
    'Times are UTC: timestamp is Unix milliseconds and datetime is the same instant in ISO 8601 with an offset.',
    'Order ids are UUIDs, written as strings; an id that is not a UUID names no order and is refused as not found.',
    'Every price, amount, fee and balance is a decimal string ("0.015"), never a JSON number.',
  ])
    await expect(body).toContainText(rule);
  // The symbol format, by example: spot, a linear perpetual, and the encoded form in a path.
  const SYMBOL = /^[A-Z0-9]+\/[A-Z0-9]+(:[A-Z0-9]+(-\d+)?)?$/;
  for (const example of ['BTC/USDT', 'BTC/USDT:USDT']) {
    expect(example).toMatch(SYMBOL);
    await expect(body).toContainText(example);
  }
  await expect(body).toContainText('/api/v1/ticker/BTC%2FUSDT');
  // Any market the running stack lists is named in that format.
  // The list takes an explicit window (a blank one refuses with trade.markets_limit_unset), so ask for the published maximum.
  const markets = await page.request.get('/api/v1/markets?limit=500');
  expect(markets.ok(), await markets.text()).toBe(true);
  // The stack lists its default markets (BTC/USDT, ETH/USDT and others), so the list is never empty here.
  const listedMarkets = await markets.json();
  expect(Array.isArray(listedMarkets) && listedMarkets.length > 0, JSON.stringify(listedMarkets).slice(0, 200)).toBe(true);
  for (const market of listedMarkets) expect(market.symbol).toMatch(SYMBOL);
  // The running stack answers as the JSON rule says: application/json, in UTF-8.
  expect(markets.headers()['content-type'] ?? '').toMatch(/^application\/json(;\s*charset=utf-8)?$/i);

  await page.goto('/developers/reference');
  await expect(page.getByRole('heading', { name: 'API reference', level: 1, exact: true })).toBeVisible();
  const product = (tag) => page.getByRole('region', { name: tag[0].toUpperCase() + tag.slice(1), exact: true });
  // Every route in svc-trade's live inventory, read from the running stack, is listed under its product, by method and path.
  const live = await liveInventory(page);
  const spec = await (await page.request.get('/developers/openapi.json')).json();
  const tagOf = new Map(
    Object.entries(spec.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => [
        `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`,
        operation.tags[0],
      ]),
    ),
  );
  for (const line of live) {
    expect(tagOf.get(line), `${line} is in the live inventory but not in the reference`).toBeDefined();
    await expect(product(tagOf.get(line)).getByRole('rowheader', { name: line, exact: true }), line).toBeVisible();
  }
  // And every route the reference lists sits under the product its file names.
  for (const [line, tag] of tagOf) await expect(product(tag).getByRole('rowheader', { name: line, exact: true }), line).toBeVisible();
  // Every stream svc-ws serves, read from its own inventory on the running stack (GET /ws/streams through the Customer
  // server, as nginx routes it), is listed exactly once, inside the product section the inventory names, under its door,
  // with its door path and its permission; and the reference lists no stream the inventory does not, in any section.
  const liveStreams = await streamInventory(page);
  expect(liveStreams.length).toBeGreaterThan(0);
  const rows = page.getByRole('main').locator('tr[data-stream-door]');
  await expect(rows).toHaveCount(liveStreams.length);
  for (const tag of new Set(liveStreams.map((stream) => stream.product))) {
    await expect(product(tag).locator('tr[data-stream-door]'), tag).toHaveCount(liveStreams.filter((s) => s.product === tag).length);
  }
  for (const stream of liveStreams) {
    const row = product(stream.product).locator(`tr[data-stream-door="${stream.door}"][data-stream-channel="${stream.channel}"]`);
    const name = `${stream.product} ${stream.door} ${stream.channel}`;
    await expect(row, name).toHaveCount(1);
    await expect(row.getByRole('rowheader'), name).toHaveText(stream.channel.endsWith('.') ? `${stream.channel}<symbol>` : stream.channel);
    await expect(row.getByRole('cell').first(), name).toContainText(stream.path);
    await expect(row.getByRole('cell').last(), name).toHaveText(stream.access === 'private' ? 'your own data; trade:read' : 'public');
  }
  // The stack sets the multiplexed door's labelled TEST values (tooling/profiles/test-owner-values/ws.json), so every
  // door, the multiplexed one included, is listed up with no refusal.
  expect(
    liveStreams.map(({ door, mounted, refusal }) => [door, mounted, refusal ?? null]),
    JSON.stringify(liveStreams),
  ).toEqual(liveStreams.map(({ door }) => [door, true, null]));
  expect(
    liveStreams.some(({ door }) => door === 'mux'),
    'the inventory lists the multiplexed door',
  ).toBe(true);

  // With the Customer server's WebSocket upstream blank, the inventory refuses with its typed code, and the reference
  // still lists every stream; restored, the inventory reads back the same.
  wsUpstream(false);
  try {
    const refused = await page.request.get('/ws/streams');
    expect(refused.status()).toBe(503);
    expect(await refused.json()).toEqual({
      code: 'ws.upstream_unset',
      key: 'CUSTOMER_WS_URL',
      message: 'CUSTOMER_WS_URL is not wired. The Customer server has no WebSocket upstream.',
    });
    await page.goto('/developers/reference');
    await expect(page.getByRole('main').locator('tr[data-stream-door]')).toHaveCount(liveStreams.length);
  } finally {
    wsUpstream(true);
  }
  expect(await streamInventory(page)).toEqual(liveStreams);
});

test(`${J} #5 downloads the OpenAPI file and a collection, and opens the agent docs index: every route with scope, cost and errors; each page once with a markdown variant`, async ({
  page,
}) => {
  // "Every route" is svc-trade's own inventory: the routes its router mounted on this stack, each once.
  const live = await routeInventory(page);
  const liveLines = live.map((route) => `${route.method} ${route.path}`);
  expect(liveLines.length).toBeGreaterThan(90);
  expect(new Set(liveLines).size).toBe(liveLines.length);

  await page.goto('/developers/openapi');
  await expect(page.getByRole('heading', { name: 'Machine-readable specs', level: 1, exact: true })).toBeVisible();
  const download = page.getByRole('link', { name: /Download the OpenAPI file/ });
  await expect(download).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  const spec = JSON.parse(await readDownload(file));
  expect(spec.openapi).toMatch(/^3\./);
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      line: `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`,
      operation,
    })),
  );
  // The file lists every live route exactly once, and nothing the router did not mount.
  expect(operations.map(({ line }) => line).sort()).toEqual([...liveLines].sort());
  // Each route's access and scopes are the ones its registration declares, its cost is set, and it names its refusals.
  for (const { line, operation } of operations) {
    const declared = live.find((route) => `${route.method} ${route.path}` === line);
    expect({ line, access: operation['x-access'], scopes: operation['x-scopes'] }).toEqual({
      line,
      access: declared.access,
      scopes: declared.scopes ?? [],
    });
    expect({ line, cost: operation['x-cost'] }).toEqual({ line, cost: 1 });
    expect({ line, refusals: Object.keys(operation.responses).filter((status) => /^[45]/.test(status)).length > 0 }).toEqual({
      line,
      refusals: true,
    });
    // The signed-out refusal is always stated: null on a public route, the 401 itself (also listed as a response) elsewhere.
    expect({
      line,
      signedOutStated: operation['x-signed-out'] !== undefined,
      publicWithoutRefusal: operation['x-signed-out'] === null,
      lists401: '401' in operation.responses,
    }).toEqual({
      line,
      signedOutStated: true,
      publicWithoutRefusal: declared.access === 'public',
      lists401: declared.access !== 'public',
    });
  }

  // A caller with no credential: every route the file calls private or internal answers 401 with the exact field and
  // code the file names, and every public route answers without asking for one. Every route is called before the one
  // comparison, so a run names every route that disagrees.
  const answered = [];
  const documented = [];
  for (const { line, operation } of operations) {
    const [method, path] = line.split(' ');
    const response = await page.request.fetch(concrete(path), {
      method,
      ...(method === 'GET' || method === 'DELETE' ? {} : { data: {} }),
    });
    const body = await response.json().catch(() => null);
    const expected = operation['x-signed-out'];
    answered.push({ line, refusedSignedOut: response.status() === 401, code: expected ? body?.[expected.field] : null });
    documented.push({ line, refusedSignedOut: expected !== null, code: expected?.code ?? null });
  }
  expect(answered).toEqual(documented);

  const [collection] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Download the collection/ }).click(),
  ]);
  expect(collection.suggestedFilename()).toMatch(/\.json$/);
  const requests = JSON.parse(await readDownload(collection))
    .item.flatMap((folder) => folder.item)
    .map(({ request }) => ({
      line: `${request.method} /${request.url.path.join('/')}`,
      keyed: request.header.some((header) => header.key === 'Authorization'),
    }));
  // The collection is one request for every live route, each once; only a private route carries the key header.
  expect(requests.map(({ line }) => line).sort()).toEqual([...liveLines].sort());
  expect(
    requests
      .filter(({ keyed }) => keyed)
      .map(({ line }) => line)
      .sort(),
  ).toEqual(
    live
      .filter((route) => route.access === 'private')
      .map((route) => `${route.method} ${route.path}`)
      .sort(),
  );

  // The agent index lists every portal docs page exactly once, each beside its markdown variant. The portal's docs pages
  // are the home page, its base-address table, and each section /developers?at=sections marks `data-section-state="page"`; the two of
  // those that read live notices (status, changelog) are listed once by their own address instead.
  const index = await page.request.get('/developers/llms.txt');
  expect(index.ok()).toBe(true);
  const indexText = await index.text();
  // The stack answers a missing file with the app shell, so a 200 alone proves nothing: the file itself must come back.
  expect(indexText).not.toMatch(/<!doctype html/i);
  await page.goto('/developers');
  await page.getByRole('main').getByRole('link', { name: 'Your own orders need a key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All developer sections', level: 2, exact: true })).toBeFocused();
  // evaluateAll does not wait, so wait for the rendered list first.
  const portalLinks = page.getByRole('main').locator('li[data-section-state="page"]').getByRole('link');
  await expect(portalLinks.first()).toBeVisible();
  const written = await portalLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  const livePages = ['/developers/status', '/developers/changelog'];
  for (const href of livePages) {
    expect(written).toContain(href);
    expect(indexText.split(`(${href})`).length - 1, `${href} in llms.txt`).toBe(1);
  }
  const docsPages = ['/developers', '/developers/hosts', ...written.filter((href) => !livePages.includes(href))];
  expect(docsPages.length).toBeGreaterThan(5);
  const listed = indexText.match(/\/developers\/[a-z-]+\.md/g) ?? [];
  // Every docs page is listed exactly once, and nothing else is listed as a docs page.
  expect([...listed].sort()).toEqual(docsPages.map((href) => (href === '/developers' ? '/developers/index.md' : `${href}.md`)).sort());
  for (const md of listed) {
    const variant = await page.request.get(md);
    expect(variant.ok(), md).toBe(true);
    const text = await variant.text();
    expect(text, md).not.toMatch(/<!doctype html/i);
    expect(text, md).toMatch(/^# \S/);
  }
  // The markdown reference names every live route.
  const reference = await (await page.request.get('/developers/reference.md')).text();
  for (const line of liveLines) expect(reference, line).toContain(line);
});

test(`${J} #6 reads which data products I may use and on what terms: redistribution, retention and entitlement per product, "not set" where unset`, async ({
  page,
}) => {
  await page.goto('/developers/data-terms');
  await expect(page.getByRole('heading', { name: /Market data terms/, level: 1 })).toBeVisible();
  const table = tableIn(page, /data products/i);
  for (const column of ['Product', 'Entitlement', 'Redistribution', 'Retention']) {
    await expect(table.getByRole('columnheader', { name: column })).toBeVisible();
  }
  const rows = bodyRows(table);
  const PRODUCTS = ['ticker', 'depth_l1', 'depth_l2', 'candles', 'trades', 'index'];
  const TERMS = ['entitlement', 'redistribution', 'retention', 'privacy', 'commercial'];
  await expect(table.getByRole('columnheader')).toHaveText([
    'Product',
    'Entitlement',
    'Redistribution',
    'Retention',
    'Privacy',
    'Commercial terms',
  ]);
  await expect(rows).toHaveCount(PRODUCTS.length);
  const rowOf = (product) => table.locator(`tbody tr[data-product="${product}"]`);
  // Each product's terms, read back from svc-trade and compared cell by cell. The stack's TEST terms publish five
  // products and leave index out, so a set row and an unset one are both on this page.
  const { products } = await published(page, 'data-terms');
  expect(products.map((row) => row.product)).toEqual(PRODUCTS);
  expect(products.filter((row) => row.terms === null).map((row) => row.product)).toEqual(['index']);
  for (const { product, terms } of products.filter((row) => row.terms !== null)) {
    await expect(rowOf(product)).toHaveAttribute('data-terms-state', 'set');
    await expect(rowOf(product).getByRole('cell')).toHaveText(TERMS.map((term) => terms[term]));
  }
  // A term the owner has not set reads "not set", never an invented value or a blank.
  const unsetRow = async (product) => {
    await expect(rowOf(product)).toHaveAttribute('data-terms-state', 'unset');
    await expect(rowOf(product).getByRole('cell')).toHaveText(TERMS.map(() => 'not set'));
  };
  await unsetRow('index');
  await expect(page.getByTestId('developers-data-terms-unset')).toHaveCount(0);

  // With the owner's terms blank, svc-trade refuses with its one code, the page says so with that code, and every
  // product reads "not set" for every term.
  try {
    tradeDeveloperValues('DATA_TERMS');
    await refusedBlank(page, 'data-terms', 'trade.developer_data_terms_unset');
    await page.reload();
    await expect(page.getByTestId('developers-data-terms-unset')).toHaveAttribute('data-code', 'trade.developer_data_terms_unset');
    await expect(page.getByTestId('developers-data-terms-unset')).toHaveText(
      'No term is published yet: each one reads not set until the owner sets it.',
    );
    for (const product of PRODUCTS) await unsetRow(product);
  } finally {
    tradeDeveloperValues(null);
  }
  await page.reload();
  await expect(rowOf('ticker')).toHaveAttribute('data-terms-state', 'set');
});

test(`${J} #7 searches the docs for something that does not exist: the empty search state`, async ({ page }) => {
  await page.goto('/developers');
  await page.getByRole('main').getByRole('link', { name: 'Your own orders need a key', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All developer sections', level: 2, exact: true })).toBeFocused();
  const search = page.getByRole('searchbox', { name: /Search the developer docs/ });
  await expect(search).toBeVisible();
  await search.fill('zz-no-such-developer-topic');
  await search.press('Enter');
  await expect(page.getByRole('main').getByRole('status')).toContainText(
    'Nothing in the developer docs matches “zz-no-such-developer-topic”.',
  );
});
