// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Issue 13988: the look gate's kit check found the trading tools (bots, copy, calendar, news, orders, risk, screener,
// staking, vaults, downloads, lead apply) and the Blueprint crew rendered in the older wrapper (`.legacy-room`), the
// Bots room's sheet reading old token names, and raw controls in the news, calendar and order history rooms.
vi.mock('../features/trade/TradeRoutes', () => ({ TradeRoutes: ({ path }: { path: string }) => <p data-room={path} /> }));
vi.mock('../features/more/MoreRoutes', () => ({ MoreRoutes: ({ path }: { path: string }) => <p data-room={path} /> }));

import { LegacyRoom, type LegacyArea } from './LegacyRoom';

const ON_KIT: ReadonlyArray<[LegacyArea, string]> = [
  ['more', '/blueprint/crew'],
  ['trade', '/trade/bots'],
  ['trade', '/trade/bots/signals/publish'],
  ['trade', '/copy/lead/apply'],
  ['trade', '/trade/calendar'],
  ['trade', '/trade/copy'],
  ['trade', '/trade/markets/downloads'],
  ['trade', '/trade/news'],
  ['trade', '/trade/orders'],
  ['trade', '/trade/orders?product=futures'],
  ['trade', '/trade/risk'],
  ['trade', '/trade/screener'],
  ['trade', '/trade/staking'],
  ['trade', '/trade/vaults'],
];

let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

async function draw(area: LegacyArea, path: string) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<LegacyRoom area={area} path={path} />));
  return host;
}

describe('#13988: the trading tools render on the kit, with no older wrapper', () => {
  it.each(ON_KIT)('%s %s has no .legacy-room around it', async (area, path) => {
    const page = await draw(area, path);
    expect(page.querySelector('.legacy-room, .if-business')).toBeNull();
  });

  it('a trade room not yet on the kit keeps the wrapper', async () => {
    const page = await draw('trade', '/trade/margin');
    expect(page.querySelector('.legacy-room')).not.toBeNull();
  });

  it("the Copy and Bots rooms' sheet reads no old token name", () => {
    const css = readFileSync(join(import.meta.dirname, '../screens/trade/copybots/copybots.css'), 'utf8');
    expect(css.match(/--if-(?:fg|line|r|text|leading|font|lime|panel|warn|error)[a-z0-9-]*/g) ?? []).toEqual([]);
  });

  it('the news, calendar and order history rooms draw no raw control', () => {
    for (const file of ['../features/trade/news/NewsRooms.tsx', '../features/trade/orders/OrderHistoryRoom.tsx']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source.match(/<(?:select|input|textarea|button)\b/g) ?? [], file).toEqual([]);
    }
  });
});
