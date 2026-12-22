import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList } from '../../app/beta-volt';
import { rooms } from '../../app/navigation';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';
import { SECTIONS } from './developers-model';

const onPhone = () => {
  if (typeof window === 'undefined') vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  else vi.stubGlobal('matchMedia', () => ({ matches: false }));
};

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T09:00:00Z') }));
afterEach(() => vi.useRealTimers());

const portal = (path: string, search = '') =>
  renderToString(
    <SessionProvider>
      <DevelopersRoutes path={path} search={search} />
    </SessionProvider>,
  );

describe('a section whose page the beta leaves out (#13188)', () => {
  beforeEach(onPhone);
  afterEach(() => vi.unstubAllGlobals());
  const row = (id: string) =>
    portal('/developers', '?at=sections')
      .split('<li')
      .find((item) => item.includes(`href="/developers/${id}"`))!;

  it.each(['webhooks', 'business-cards'])('%s says it is not in this beta, in the section list and on its own page', (id) => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(row(id)).toContain('Not in this beta');
    expect(row(id)).not.toContain('Published');
    const page = portal(`/developers/${id}`);
    expect(page).toContain('The page for this section is not part of this beta.');
    expect(page).not.toContain('Open the published page');
  });

  it('keeps Published for a section the beta shows, and for every section in other builds', () => {
    expect(row('business-cards')).toContain('Published');
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(row('sandbox')).toContain('Published');
  });
});

describe("the portal on the phone's kit (#13328)", () => {
  beforeEach(onPhone);
  afterEach(() => vi.unstubAllGlobals());
  const items = () =>
    portal('/developers', '?at=sections')
      .split('<li')
      .filter((item) => /data-section-state="/.test(item));

  it('draws every section as a row named by its title alone, its state in words under its name when its page is elsewhere or waits', () => {
    const rows = items();
    expect(rows).toHaveLength(SECTIONS.length);
    for (const row of rows) {
      const link = /<a [^>]*class="app-row"[^>]*>/.exec(row)?.[0] ?? '';
      const title = /<span class="app-row__name">([^<]+)<\/span>/.exec(row)?.[1];
      expect(link).toContain(`aria-label="${title}"`);
      expect(row).toContain('app-row__chev');
      if (row.includes('data-section-state="page"')) expect(row).not.toContain('app-row__sub');
      else expect(row).toMatch(/<span class="app-row__sub">(Published|Not in this beta|Not published)/);
    }
  });

  // Catches: /developers falling back to the old kit; the journeys read its words, regions and data attributes, which both looks carry.
  it('#15111: is drawn in the app design system, its sections one tap from the home, each audience a panel and no old-kit part', () => {
    const html = portal('/developers', '?at=sections');
    expect(html).toMatch(/^<div data-system="app"/);
    expect(html).toContain('<section class="app-panel" aria-labelledby="dev-sections">');
    for (const id of ['dev-exchange', 'dev-institutional', 'dev-embedded', 'dev-broker', 'dev-practice', 'dev-access'])
      expect(html).toContain(`<section class="app-ledger-list" aria-labelledby="${id}">`);
    expect(html).not.toMatch(/class="lt-/);
  });

  it('filters the changelog with the kit controls: the area select named by its words alone, the breaking box beside its words', () => {
    const html = portal('/developers/changelog');
    const label = /<span id="([^"]+)">Area<\/span><select aria-labelledby="([^"]+)"/.exec(html);
    expect(label?.[1]).toBeTruthy();
    expect(label?.[2]).toBe(label?.[1]);
    expect(html).toMatch(/<label class="lt-field"><input type="checkbox"[^>]*\/><span>Breaking changes only<\/span><\/label>/);
  });

  // Catches: an undrawn panel back on the phone's /developers, a drawn one gone, or a link that opens nowhere; only this draws the whole page.
  it('#15399: holds the ten drawn panels, and nothing else', () => {
    const html = portal('/developers');
    const titles = [...html.matchAll(/<h2 class="app-(?:head|ident__name)"[^>]*>([^<]+)/g)].map((match) => match[1]);
    expect(titles).toEqual([
      'Trade from your own code',
      'Place an order',
      'Exchange API',
      'Base addresses',
      'Changelog',
      'Your API keys',
      'Rate limit',
      'Service status',
      'Data downloads',
      'Developer support',
    ]);
    expect([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].filter(([, href]) => !/^\/[a-z]/.test(href!))).toEqual([]);
  });
});

describe('the API reference on a phone (#15774)', () => {
  beforeEach(onPhone);
  afterEach(() => vi.unstubAllGlobals());
  // Catches: a reference cell without data-label, which the kit's phone rule keeps as a column, so at 390px names break into 4-letter chunks and the page widens 37px; jsdom has no layout, so types, lint and the render record never see it.
  it('labels every route and stream cell so each row stacks on a narrow screen', () => {
    const page = portal('/developers/reference');
    const cells = page.match(/<td[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) expect(cell).toMatch(/ data-label="[^"]+"/);
  });
});

describe('the developer desk on a computer', () => {
  afterEach(() => vi.unstubAllGlobals());

  // Catches: a desktop developer room that loses its rail, its side or its one h1, a rail link that opens nowhere, or an unpublished section shown as published.
  it('draws the rail with every section, the reading column and the side in one workspace, under one h1', () => {
    const html = portal('/developers');
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain('<nav class="dev-contents" aria-label="Contents"');
    expect(html).toContain('class="dev-side"');
    expect(html).toContain('aria-label="Search the developer docs"');
    for (const href of ['/developers/quickstart', '/developers/hosts', '/developers/downloads', '/developers/reference'])
      expect(html).toContain(`href="${href}"`);
    expect([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].filter(([, href]) => !/^\/[a-z]/.test(href!))).toEqual([]);
    for (const id of ['versioning', 'fix']) {
      const entry = html.split('<li').find((item) => item.includes(`href="/developers/${id}"`)) ?? '';
      expect(entry).toContain('Not published');
    }
  });

  // Catches: a reference whose side reads nothing until a row is chosen, or that chooses two rows at once.
  it('opens the reference on its first route, chosen in the table and read in the side with its curl and answers', () => {
    const html = portal('/developers/reference');
    expect(html).toContain('<tr id="fetchTime"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('curl -X GET &quot;/api/v1/time&quot;');
    expect(html).toContain('edge.rate_limited');
  });

  // Catches: a section the beta leaves out that the desktop desk still offers as published.
  it.each(['webhooks', 'business-cards'])('%s says it is not in this beta, in the section list and on its own page', (id) => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const row = portal('/developers', '?at=sections')
      .split('<li')
      .find((item) => item.includes(`href="/developers/${id}"`))!;
    expect(row).toContain('Not in this beta');
    const page = portal(`/developers/${id}`);
    expect(page).toContain('The page for this section is not part of this beta.');
    expect(page).not.toContain('Open the published page');
  });
});
