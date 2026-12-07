import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const session = {
  userId: null as string | null,
  api: {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  },
};
vi.mock('../../session/session', () => ({ useSession: () => session, useApi: () => session.api }));
import { addToWatchlist, DEFAULT_WINDOW, readWatchlist, readWindow, removeFromWatchlist, saveWindow } from './storage';
import { TokenPage } from './TokenPage';
import { exactUnits } from './format';

const TOKEN = '0x4200000000000000000000000000000000000006';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('Tokens room storage', () => {
  it('keeps the window and the watchlist once each, by lower-case address', () => {
    vi.stubGlobal('window', { localStorage: memoryStorage() });
    expect(readWindow()).toBe(DEFAULT_WINDOW);
    saveWindow('24h');
    expect(readWindow()).toBe('24h');
    expect(addToWatchlist(TOKEN.toUpperCase().replace('0X', '0x'))).toEqual({ ok: true, list: [TOKEN] });
    expect(addToWatchlist(TOKEN)).toEqual({ ok: true, list: [TOKEN] });
    expect(readWatchlist()).toEqual([TOKEN]);
    expect(removeFromWatchlist(TOKEN)).toEqual({ ok: true, list: [] });
  });
  it('reads a damaged saved list as empty, not as blocked storage, so a token can still be added', () => {
    const storage = memoryStorage();
    storage.setItem('intafaced.tokens.watchlist', '{not json');
    vi.stubGlobal('window', { localStorage: storage });
    expect(readWatchlist()).toEqual([]);
    expect(addToWatchlist(TOKEN)).toEqual({ ok: true, list: [TOKEN] });
  });
  it('tells a failed write apart from blocked storage, and keeps the list as it was', () => {
    const storage = memoryStorage();
    storage.setItem('intafaced.tokens.watchlist', JSON.stringify([TOKEN]));
    storage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    vi.stubGlobal('window', { localStorage: storage });
    expect(addToWatchlist('0x' + '1'.repeat(40))).toEqual({ ok: false, reason: 'not_saved' });
    expect(readWatchlist()).toEqual([TOKEN]);
  });
  it('works with blocked storage: the default window, and a watchlist that says it cannot be kept', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(readWindow()).toBe(DEFAULT_WINDOW);
    expect(() => saveWindow('6h')).not.toThrow();
    expect(readWatchlist()).toBeNull();
    expect(addToWatchlist(TOKEN)).toEqual({ ok: false, reason: 'blocked' });
  });
});

describe('Token figures', () => {
  it("shows base units in full at the token's decimals", () => {
    expect(exactUnits('40000000', 6)).toBe('40');
    expect(exactUnits('1', 18)).toBe('0.000000000000000001');
    expect(exactUnits('123456789012345678901', 18)).toBe('123.456789012345678901');
    expect(exactUnits('-1500', 3)).toBe('-1.5');
    expect(exactUnits('7', 0)).toBe('7');
  });
});

describe('Token page', () => {
  it('reads the token before it shows any fact, with no figure before data', () => {
    vi.stubGlobal('window', { localStorage: memoryStorage() });
    const html = renderToStaticMarkup(<TokenPage address={TOKEN} />);
    expect(html).toMatch(new RegExp(`<h1[^>]*>Token ${TOKEN}</h1>`));
    expect(html).toContain('Reading the pools');
    expect(html).toContain('Add to watchlist');
    expect(html).not.toContain('data-testid="token-price"');
    expect(html).not.toMatch(/\$\d/);
    // The scam report count reads on its own and shows no number before its read lands.
    expect(html).toContain('Scam reports');
    expect(html).toContain('Reading the reports');
    expect(html).not.toContain('data-testid="scam-reports"');
  });
});
