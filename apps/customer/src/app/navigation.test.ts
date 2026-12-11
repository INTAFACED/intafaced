import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRoom, resolveAlias, rooms, searchRooms } from './navigation';
import { screens } from './screens';







it('lists a room searched by its own title before any room that only mentions it, so a short list keeps it', () => {
  for (const mode of ['Personal', 'Business'] as const)
    for (const room of searchRooms('', mode)) {
      const found = searchRooms(room.title, mode);
      const named = found.filter((other) => other.title.toLowerCase() === room.title.toLowerCase());
      expect(found.slice(0, named.length), `${mode}: ${room.title}`).toContain(room);
    }
  expect(searchRooms('payments', 'Business')[0]?.path).toBe('/pay/payments');
});






describe('resolveAlias (UI-SPEC 3.2)', () => {
  const resolve = (path: string, search = '') => {
    const room = findRoom(path);
    return room ? resolveAlias(room, path, search) : undefined;
  };
  it('opens the futures desk on the contract its address names', () => {
    expect(resolve('/trade/futures/BTC-PERP')).toBe('/trade/futures?symbol=BTC-PERP');
    expect(resolve('/trade/futures/eth-perp', '?from=markets')).toBe('/trade/futures?from=markets&symbol=ETH-PERP');
    expect(resolve('/trade/futures')).toBeUndefined();
  });
  it("forwards the desk's old address to it, on the market its link names", () => {
    expect(resolve('/trade/perps')).toBe('/trade/futures');
    expect(resolve('/trade/perps', '?symbol=ETH-PERP')).toBe('/trade/futures?symbol=ETH-PERP');
  });
  it('forwards the old Data downloads address under Trade to its place under Developers (issue 14349)', () => {
    expect(resolve('/trade/markets/downloads')).toBe('/developers/downloads');
    expect(resolve('/trade/markets/downloads', '?kind=trades')).toBe('/developers/downloads?kind=trades');
    expect(findRoom('/developers/downloads')?.alias).toBeUndefined();
    expect(resolve('/developers/downloads')).toBeUndefined();
  });
});

describe('route table', () => {
  const follow = (start: string) => {
    let [path = '/', search = ''] = start.split(/(?=\?)/);
    for (let hop = 0; hop < 4; hop += 1) {
      const room = findRoom(path);
      const next = room ? resolveAlias(room, path, search) : undefined;
      if (!next) return `${path}${search}`;
      [path = '/', search = ''] = next.split(/(?=\?)/);
    }
    throw new Error(`alias chain too long from ${start}`);
  };
  it("gives every redesigned screen a registered, existing screen folder (Home is B4's and may not exist yet)", () => {
    const ids = new Set(rooms.flatMap((room) => (room.screen ? [room.screen] : [])));
    expect([...ids].sort()).toEqual(Object.keys(screens).sort());
    for (const id of ids) {
      if (id === 'home') continue;
      const at = (folder: string) => existsSync(fileURLToPath(new URL(`${folder}/index.tsx`, import.meta.url)));
      const [feature, ...rest] = id.split('/');
      expect(at(['../features', feature, 'screen', ...rest].join('/')), id).toBe(true);
    }
  });
});



