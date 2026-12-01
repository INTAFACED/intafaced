// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cleanFavorites,
  favoritesKey,
  readFavorites,
  resetFavoritesCache,
  syncAccount,
  toggleFavorite,
  toggleOnAccount,
  writeFavorites,
} from './favorites';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

beforeEach(() => {
  resetFavoritesCache();
  localStorage.clear();
});

describe('favourites storage', () => {
  it('uses the same key as the existing trade screen so saved favourites survive', () => {
    expect(favoritesKey('user-1')).toBe('trade-favorites:user-1');
    expect(favoritesKey(null)).toBe('trade-favorites:guest');
    expect(favoritesKey(undefined)).toBe('trade-favorites:guest');
  });

  it('reads a list written by the old screen', () => {
    const storage = fakeStorage({ 'trade-favorites:user-1': JSON.stringify(['BTC/USDT', 'ETH/USDT']) });
    expect(readFavorites('user-1', storage)).toEqual(['BTC/USDT', 'ETH/USDT']);
  });

  it('writes the same JSON shape the old screen reads', () => {
    const storage = fakeStorage();
    writeFavorites('user-1', ['IFC/USDT'], storage);
    expect(storage.data.get('trade-favorites:user-1')).toBe('["IFC/USDT"]');
  });

  it('toggles a symbol on and off', () => {
    const storage = fakeStorage();
    expect(toggleFavorite('u', 'BTC/USDT', storage)).toEqual(['BTC/USDT']);
    expect(toggleFavorite('u', 'ETH/USDT', storage)).toEqual(['BTC/USDT', 'ETH/USDT']);
    expect(toggleFavorite('u', 'BTC/USDT', storage)).toEqual(['ETH/USDT']);
  });

  it('keeps users apart', () => {
    const storage = fakeStorage();
    writeFavorites('a', ['BTC/USDT'], storage);
    expect(readFavorites('b', storage)).toEqual([]);
  });

  it('ignores junk in storage', () => {
    expect(readFavorites('u', fakeStorage({ 'trade-favorites:u': 'not json' }))).toEqual([]);
    expect(readFavorites('u', fakeStorage({ 'trade-favorites:u': '{"a":1}' }))).toEqual([]);
    expect(cleanFavorites(['BTC/USDT', 3, null, ' ', 'BTC/USDT', ' ETH/USDT '])).toEqual(['BTC/USDT', 'ETH/USDT']);
  });

  it('survives storage that throws, keeping the list for the tab', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    writeFavorites('u', ['BTC/USDT'], broken);
    expect(readFavorites('u', broken)).toEqual(['BTC/USDT']);
    expect(readFavorites('u', null)).toEqual(['BTC/USDT']);
  });
});

/** A fake account behind the identity preferences door: one `trade.favorites` record, compare-and-set on its version. */
function fakeAccount(start: { version: number; value: string[] | null }, refuse: string | null = null) {
  const account = { ...start, writes: 0 };
  const api = {
    call: async (record: { name: string }, input: { value?: string[]; ifVersion?: number }) => {
      if (record.name === 'identity.preferences.get')
        return { ok: true as const, data: { namespace: 'trade.favorites', version: account.version, value: account.value } };
      account.writes += 1;
      if (refuse) return { ok: false as const, reason: 'refused', message: refuse, code: refuse, status: 422 };
      if (input.ifVersion !== account.version)
        return { ok: false as const, reason: 'refused', message: 'preferences.version_conflict', status: 409 };
      account.version += 1;
      account.value = input.value ?? [];
      return {
        ok: true as const,
        data: { namespace: 'trade.favorites', version: account.version, value: account.value, outcome: 'stored' },
      };
    },
  };
  return { account, api: api as never };
}

describe('favourites kept on the account (intafaced issue 12318)', () => {
  it('a star set on one device is read on another, whose browser held none', async () => {
    const { account, api } = fakeAccount({ version: 0, value: null });
    await syncAccount(api, 'u1').chain;
    await toggleOnAccount(api, 'u1', 'BTC-PERP');
    expect(account.value).toEqual(['BTC-PERP']);
    // Another device: nothing in its browser, nothing read yet.
    resetFavoritesCache();
    localStorage.clear();
    expect(readFavorites('u1')).toEqual([]);
    await syncAccount(api, 'u1').chain;
    expect(readFavorites('u1')).toEqual(['BTC-PERP']);
  });

  it('carries stars this browser saved before up to an account that has none, once', async () => {
    localStorage.setItem('trade-favorites:u2', JSON.stringify(['BTC/USDT', 'ETH/USDT']));
    const { account, api } = fakeAccount({ version: 0, value: null });
    await syncAccount(api, 'u2').chain;
    expect(account).toMatchObject({ version: 1, value: ['BTC/USDT', 'ETH/USDT'], writes: 1 });
  });

  it("the account's list wins over this browser's copy when the account has one", async () => {
    localStorage.setItem('trade-favorites:u3', JSON.stringify(['ETH/USDT']));
    const { account, api } = fakeAccount({ version: 4, value: ['BTC-PERP'] });
    await syncAccount(api, 'u3').chain;
    expect(readFavorites('u3')).toEqual(['BTC-PERP']);
    expect(account.writes).toBe(0);
  });

  it('a write that meets a newer version is applied to it, never over it', async () => {
    const { account, api } = fakeAccount({ version: 1, value: ['BTC-PERP'] });
    await syncAccount(api, 'u4').chain;
    // Another device stars ETH-PERP after this one read.
    account.version = 2;
    account.value = ['BTC-PERP', 'ETH-PERP'];
    await toggleOnAccount(api, 'u4', 'BTC-USDC');
    expect(account.value).toEqual(['BTC-PERP', 'ETH-PERP', 'BTC-USDC']);
    expect(readFavorites('u4')).toEqual(['BTC-PERP', 'ETH-PERP', 'BTC-USDC']);
  });

  it("a refused write puts the account's list back", async () => {
    const { api } = fakeAccount({ version: 1, value: ['BTC-PERP'] }, 'identity.preferences_value_invalid');
    await syncAccount(api, 'u5').chain;
    await toggleOnAccount(api, 'u5', 'ETH-PERP');
    expect(readFavorites('u5')).toEqual(['BTC-PERP']);
  });

  it("an account that can't be read leaves this browser's copy, and is asked again next time", async () => {
    localStorage.setItem('trade-favorites:u6', JSON.stringify(['ETH/USDT']));
    let reads = 0;
    const api = { call: async () => ((reads += 1), { ok: false as const, reason: 'unreachable', message: 'down' }) } as never;
    await syncAccount(api, 'u6').chain;
    expect(readFavorites('u6')).toEqual(['ETH/USDT']);
    await syncAccount(api, 'u6').chain;
    expect(reads).toBe(2);
  });
});
