import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../app/beta-volt';
import { betaHidden } from '../../../app/feature-registry';
import { rooms } from '../../../app/navigation';
import betaScreens from '../../../app/beta-screens.json';
import * as chartPanel from './ChartPanel';

/** Read off the module so this file loads before the link exists and fails by its own expect. */
const WorkbenchLink = (chartPanel as Record<string, unknown>).WorkbenchLink as ((props: { symbol: string }) => ReactElement) | undefined;

// A person on the beta reaches the chart workbench from the menus. Trade's Markets opens the spot desk, and the
// desk's chart offers its market's workbench, `/charts/<pair>`, a room the beta shows. Trade's Futures opens the
// perpetuals desk, whose chart offers the same way to `/charts/BTC-PERP`, the market J-charts-desk-01 opens.

afterEach(() => vi.unstubAllGlobals());

describe("the spot desk's way to the chart workbench", () => {
  it("links to the desk market's workbench, and the beta keeps the link", () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(WorkbenchLink).toBeTypeOf('function');
    if (!WorkbenchLink) return;
    for (const [symbol, href] of [
      ['PURR-USDC', '/charts/PURR-USDC'],
      ['BTC/USDT', '/charts/BTC-USDT'],
      ['BTC-PERP', '/charts/BTC-PERP'],
    ] as const) {
      const html = renderToStaticMarkup(<WorkbenchLink symbol={symbol} />);
      expect(html).toContain(`href="${href}"`);
      expect(html).toContain('data-testid="dk-open-workbench"');
      expect(html).toContain('>Full chart<');
      expect(betaHidden(href)).toBe(false);
    }
  });

  it('sits on the venue spot and futures desks the beta shows and on the engine desk', () => {
    for (const file of ['VenueSpotDesk.tsx', 'ChartPanel.tsx', '../futures/VenueFuturesDesk.tsx'])
      expect(readFileSync(join(__dirname, file), 'utf8')).toMatch(/<WorkbenchLink symbol=\{market\.symbol\} \/>/);
  });
});
