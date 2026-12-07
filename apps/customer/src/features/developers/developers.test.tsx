import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList } from '../../app/beta-volt';
import { findRoom, rooms } from '../../app/navigation';
import { parsePortalRoute } from '../pay';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';
import { ENVIRONMENTS, PROTOCOLS, SECTIONS, connectivityOptions, developersRoute, hostTable } from './developers-model';
import {
  DEVELOPER_DATA_TERMS_UNSET,
  DEVELOPER_HOSTS_UNSET,
  DEVELOPER_REGIONAL_RULE_UNSET,
  hostsView,
  regionalRuleView,
  termsView,
} from './developers-values';

describe('developer portal model', () => {
  it('reads the address into home, hosts, a known section or unknown', () => {
    expect(developersRoute('/developers')).toEqual({ kind: 'home' });
    expect(developersRoute('/developers/')).toEqual({ kind: 'home' });
    expect(developersRoute('/developers/hosts?x=1')).toEqual({ kind: 'hosts' });
    expect(developersRoute('/developers/rest')).toEqual({ kind: 'section', id: 'rest' });
    expect(developersRoute('/developers/no-such')).toEqual({ kind: 'unknown' });
    expect(developersRoute('/developers/rest/extra')).toEqual({ kind: 'unknown' });
  });
  it('has one row per protocol and environment, every host unset until an owner value is read', () => {
    const rows = hostTable();
    expect(rows).toHaveLength(PROTOCOLS.length * ENVIRONMENTS.length);
    expect(rows.every((row) => row.cell.state === 'unset')).toBe(true);
  });
  it('shows a host only when the read returns one, and treats blank as unset', () => {
    const rows = hostTable((protocol, environment) => (protocol === 'rest' && environment === 'sandbox' ? 'host.example' : '  '));
    expect(rows.filter((row) => row.cell.state === 'set')).toEqual([
      { protocol: 'rest', environment: 'sandbox', cell: { state: 'set', host: 'host.example' } },
    ]);
  });
  it('gives every section id a room address', () => {
    for (const section of SECTIONS) expect(findRoom(`/developers/${section.id}`)?.area).toBe('public');
  });
  // J-developer-01 #1: a section published elsewhere opens as itself. Its link lands on a room of the app's own route
  // table, never the unknown address; the browser step also opens it in the running app.
  it('links every section published elsewhere to a room the app routes', () => {
    // A section whose published page is its own portal address (`/developers/sandbox`) opens there, as the browser step shows.
    const elsewhere = SECTIONS.flatMap((section) =>
      section.published && section.published.href !== `/developers/${section.id}` ? [section.published.href] : [],
    );
    expect(elsewhere).toEqual(['/pay/developer/webhooks', '/bank/business/cards#card-api']);
    for (const href of elsewhere) {
      const path = href.split('#')[0]!;
      // The merchant portal routes its own pages under one pattern room, so its own router names the page; any other
      // address is a room of its own in the app's route table.
      if (path.startsWith('/pay/')) expect(parsePortalRoute(path), href).not.toBeNull();
      else expect(findRoom(path)?.path, href).toBe(path);
    }
  });
});

describe('developer portal pages', () => {
  const visible = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  it('home lists every audience and every section, none hidden, with the hosts link and plain customer wording', () => {
    const html = renderToString(<DevelopersRoutes path="/developers" />);
    const shown = visible(html);
    for (const section of SECTIONS) expect(html).toContain(`href="/developers/${section.id}"`);
    expect(html).toContain('href="/developers/hosts"');
    expect(shown).toContain('Exchange API');
    expect(shown).toContain('Best practice');
    expect(shown).toContain('No separate access tiers are published.');
    expect(shown).not.toContain('in this build');
    expect(shown).not.toContain('Page in this portal');
    expect(shown).not.toMatch(/DV-[a-z-]+-\d{2}/);
  });
  it('home links the market data downloads, which sit under Developers rather than the Trade menu', () => {
    const html = renderToString(<DevelopersRoutes path="/developers" />);
    expect(html).toContain('href="/developers/downloads"');
    expect(visible(html)).toContain('Open data downloads');
  });
  it('opens the market data downloads at /developers/downloads (issue 14349)', () => {
    expect(developersRoute('/developers/downloads')).toEqual({ kind: 'downloads' });
    const html = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/downloads" />
      </SessionProvider>,
    );
    expect(visible(html)).toContain('Data downloads');
  });
  it('hosts page reads the published hosts before it draws a row, and writes no address of its own', () => {
    const html = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/hosts" />
      </SessionProvider>,
    );
    expect(html).toContain('Base addresses');
    expect(visible(html)).not.toContain('when the owner has set it');
    expect(html).not.toMatch(/data-host-state=/);
    expect(html).not.toMatch(/https?:\/\//);
  });
  it('a section without a page names its plain blocker, and a published one links to it', () => {
    const fix = renderToString(<DevelopersRoutes path="/developers/fix" />);
    const shown = visible(fix);
    expect(shown).toContain('No page is published for this section. It is waiting on FIX onboarding and session policy.');
    expect(shown).not.toContain('in this build');
    expect(shown).not.toMatch(/DV-[a-z-]+-\d{2}/);
    expect(fix).toContain('data-waits-for="DV-fix-01"');
    expect(renderToString(<DevelopersRoutes path="/developers/webhooks" />)).toContain('href="/pay/developer/webhooks"');
  });
  it('strategy API page links to API keys with a plain label and avoids internal RPC jargon', () => {
    const html = renderToString(<DevelopersRoutes path="/developers/quant" />);
    const shown = visible(html);
    expect(html).toContain('href="/uc/safe/api-keys/new"');
    expect(shown).toContain('Create an API key');
    expect(html).not.toContain('>/uc/safe/api-keys/new<');
    expect(shown).not.toContain('tRPC');
  });
  it('an address that names no section says so and links back', () => {
    const html = renderToString(<DevelopersRoutes path="/developers/no-such" />);
    expect(html).toContain('No such developer page');
    expect(html).toContain('href="/developers"');
  });
});

describe('a section whose page the beta leaves out (#13188)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const row = (id: string) =>
    renderToString(<DevelopersRoutes path="/developers" />)
      .split('<li')
      .find((item) => item.includes(`href="/developers/${id}"`))!;

  it.each(['webhooks', 'business-cards'])('%s says it is not in this beta, on the home list and on its own page', (id) => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(row(id)).toContain('Not in this beta');
    expect(row(id)).not.toContain('Published');
    const page = renderToString(<DevelopersRoutes path={`/developers/${id}`} />);
    expect(page).toContain('The page for this section is not part of this beta.');
    expect(page).not.toContain('Open the published page');
  });

  it('keeps Published for a section the beta shows, and for every section in other builds', () => {
    expect(row('webhooks')).toContain('Published');
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(row('sandbox')).toContain('Published');
  });
});

describe('connectivityOptions', () => {
  it('calls Internet available only once every protocol has a production host', () => {
    const only = hostTable((protocol, environment) => (protocol === 'fix' && environment === 'production' ? 'fix.example' : null));
    expect(connectivityOptions(only).find((o) => o.option === 'internet')?.state).toBe('host_unset');
    const all = hostTable((_, environment) => (environment === 'production' ? 'api.example' : null));
    expect(connectivityOptions(all).find((o) => o.option === 'internet')?.state).toBe('available');
    expect(connectivityOptions(all).find((o) => o.option === 'redundant')?.state).toBe('host_unset');
  });

  it('names each endpoint host per protocol, and none for the parked options', () => {
    const only = hostTable((protocol, environment) => (protocol === 'fix' && environment === 'production' ? 'fix.example' : null));
    const options = connectivityOptions(only);
    expect(options.find((o) => o.option === 'internet')?.hosts.map(({ protocol, cell }) => [protocol, cell])).toEqual([
      ['rest', { state: 'unset' }],
      ['websocket', { state: 'unset' }],
      ['fix', { state: 'set', host: 'fix.example' }],
    ]);
    expect(options.find((o) => o.option === 'redundant')?.hosts.every((row) => row.environment === 'regional')).toBe(true);
    expect(options.find((o) => o.option === 'colocation')?.hosts).toEqual([]);
  });
});

describe('the published developer values', () => {
  const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
  it('draws the hosts the service publishes and leaves the rest not set', () => {
    const view = hostsView(
      ready({
        hosts: [
          { protocol: 'rest' as const, environment: 'production' as const, host: 'api.a.test' },
          { protocol: 'fix' as const, environment: 'regional' as const, host: null },
        ],
      }),
    );
    expect(view.kind).toBe('table');
    if (view.kind !== 'table') throw new Error('unreachable');
    expect(view.unsetCode).toBeNull();
    const rows = hostTable(view.read);
    expect(rows.filter((row) => row.cell.state === 'set')).toEqual([
      { protocol: 'rest', environment: 'production', cell: { state: 'set', host: 'api.a.test' } },
    ]);
  });
  it('Internet is available once every production host is published; the redundant endpoint waits for every regional one', () => {
    const view = hostsView(
      ready({
        hosts: PROTOCOLS.flatMap((protocol) =>
          ENVIRONMENTS.map((environment) => ({
            protocol,
            environment,
            host: environment === 'regional' ? null : `${protocol}.${environment}.test`,
          })),
        ),
      }),
    );
    if (view.kind !== 'table') throw new Error('unreachable');
    const options = connectivityOptions(hostTable(view.read));
    expect(options.map(({ option, state }) => `${option} ${state}`)).toEqual([
      'internet available',
      'redundant host_unset',
      'low_latency parked_hardware',
      'colocation parked_hardware',
    ]);
    expect(options[0]!.hosts.map(({ cell }) => cell)).toEqual(
      PROTOCOLS.map((protocol) => ({ state: 'set', host: `${protocol}.production.test` })),
    );
  });
  it('the regional rule is the text the service publishes; blank is unset with its code; any other failure is not unset', () => {
    expect(regionalRuleView(ready({ rule: 'Regional hosts serve their region.' }))).toEqual({
      kind: 'set',
      rule: 'Regional hosts serve their region.',
    });
    expect(regionalRuleView({ status: 'failed', code: DEVELOPER_REGIONAL_RULE_UNSET })).toEqual({
      kind: 'unset',
      code: 'trade.developer_regional_rule_unset',
    });
    expect(regionalRuleView({ status: 'failed', code: 'edge.upstream_unwired' })).toEqual({ kind: 'failed' });
    expect(regionalRuleView({ status: 'loading' })).toEqual({ kind: 'loading' });
  });
  it('a blank setting draws every row not set with its code; any other failure draws no table', () => {
    const blank = hostsView({ status: 'failed', code: DEVELOPER_HOSTS_UNSET });
    expect(blank).toMatchObject({ kind: 'table', unsetCode: 'trade.developer_hosts_unset' });
    if (blank.kind !== 'table') throw new Error('unreachable');
    expect(hostTable(blank.read).every((row) => row.cell.state === 'unset')).toBe(true);
    expect(hostsView({ status: 'failed' })).toEqual({ kind: 'failed' });
    expect(hostsView({ status: 'failed', code: 'edge.upstream_unwired' })).toEqual({ kind: 'failed' });
    expect(hostsView({ status: 'loading' })).toEqual({ kind: 'loading' });
  });
  it('terms: a product the service publishes shows its terms, the rest not set; blank carries its code', () => {
    const terms = { entitlement: 'e', redistribution: 'r', retention: 'k', privacy: 'p', commercial: 'c' };
    const view = termsView(
      ready({
        products: [
          { product: 'ticker' as const, terms },
          { product: 'index' as const, terms: null },
        ],
      }),
    );
    if (view.kind !== 'table') throw new Error('unreachable');
    expect(view.termsOf('ticker')).toEqual(terms);
    expect(view.termsOf('index')).toBeNull();
    expect(view.termsOf('trades')).toBeNull();
    expect(termsView({ status: 'failed', code: DEVELOPER_DATA_TERMS_UNSET })).toMatchObject({
      kind: 'table',
      unsetCode: 'trade.developer_data_terms_unset',
    });
    expect(termsView({ status: 'failed', code: 'trade.developer_hosts_unset' })).toEqual({ kind: 'failed' });
  });
});

describe("the portal on the desk's kit (#13328)", () => {
  const items = () =>
    renderToString(<DevelopersRoutes path="/developers" />)
      .split('<li')
      .filter((item) => /data-section-state="/.test(item));

  it('draws every section as a row with its state at the end: its state in words when its page is elsewhere or waits, an arrow when it is here', () => {
    const rows = items();
    expect(rows).toHaveLength(SECTIONS.length);
    for (const row of rows) {
      expect(row).toMatch(/^ class="lt-row lt-row-between"/);
      const end = row.slice(row.indexOf('</a>'));
      if (row.includes('data-section-state="page"')) expect(end).toContain('lt-arrow-go');
      else expect(end).toMatch(/<small class="lt-hint">(Published|Not in this beta|Not published)/);
    }
  });

  it('filters the changelog with the kit controls: the area select named by its words alone, the breaking box beside its words', () => {
    const html = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/changelog" />
      </SessionProvider>,
    );
    const label = /<span id="([^"]+)">Area<\/span><select aria-labelledby="([^"]+)"/.exec(html);
    expect(label?.[1]).toBeTruthy();
    expect(label?.[2]).toBe(label?.[1]);
    expect(html).toMatch(/<label class="lt-field"><input type="checkbox"[^>]*\/><span>Breaking changes only<\/span><\/label>/);
  });
});
