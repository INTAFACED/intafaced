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


describe('developer portal pages', () => {
  const visible = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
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
