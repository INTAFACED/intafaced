import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList } from '../../app/beta-volt';
import { rooms } from '../../app/navigation';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';
import { SECTIONS } from './developers-model';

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

describe("the portal on the desk's kit (#13328)", () => {
  const items = () =>
    renderToString(<DevelopersRoutes path="/developers" />)
      .split('<li')
      .filter((item) => /data-section-state="/.test(item));

  it('draws every section as a row named by its title alone, its state in words at its end when its page is elsewhere or waits, a chevron when it is here', () => {
    const rows = items();
    expect(rows).toHaveLength(SECTIONS.length);
    for (const row of rows) {
      const link = /<a [^>]*class="app-row app-row--one"[^>]*>/.exec(row)?.[0] ?? '';
      const title = /<span class="app-row__name">([^<]+)<\/span>/.exec(row)?.[1];
      expect(link).toContain(`aria-label="${title}"`);
      if (row.includes('data-section-state="page"')) {
        expect(row).toContain('app-row__chev');
        expect(row).not.toContain('app-state');
      } else expect(row).toMatch(/<span class="app-state app-state--(plain|waiting)">.*?(Published|Not in this beta|Not published)/);
    }
  });

  // Catches: /developers falling back to the old kit; the journeys read its words, regions and data attributes, which both looks carry.
  it('#15111: is drawn in the app design system, each audience a panel and no old-kit part on the home', () => {
    const html = renderToString(<DevelopersRoutes path="/developers" />);
    expect(html).toMatch(/^<div data-system="app"/);
    for (const id of [
      'dev-search',
      'dev-exchange',
      'dev-institutional',
      'dev-embedded',
      'dev-broker',
      'dev-practice',
      'dev-access',
      'dev-hosts',
    ])
      expect(html).toContain(`<section class="app-panel" aria-labelledby="${id}">`);
    expect(html).not.toMatch(/class="lt-/);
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
