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
import { STABLECOINS_UNSET, STOCKS_BLOCKER, TokensRoom } from './TokensRoom';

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

describe('Tokens room', () => {
  it('opens on Trending with every tab, the window, the formula and a token table that is reading, with no figure before data', () => {
    vi.stubGlobal('window', { localStorage: memoryStorage() });
    const html = renderToStaticMarkup(<TokensRoom />);
    expect(html).toMatch(/<h1[^>]*>Tokens<\/h1>/);
    for (const tab of ['Trending', 'Top traded', 'New listings', 'Market brief', 'Stablecoins', 'Leaderboard', 'Stocks'])
      expect(html).toMatch(new RegExp(`role="tab"[^>]*>${tab}</button>`));
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('href="#how-trending"');
    expect(html).toMatch(/id="how-trending"[\s\S]*data-testid="trending-formula"/);
    // The link and the section it jumps to never repeat the same words.
    expect(html.match(/How trending is worked out/g)).toHaveLength(1);
    expect(html).toMatch(/<h3>The growth formula<\/h3>/);
    expect(html).toContain('aria-label="Tokens"');
    expect(html).toContain('Reading the pools');
    expect(html).not.toContain('data-testid="token-growth"');
    expect(html).not.toMatch(/\$\d/);
    expect(html).toMatch(/<label[^>]*><span>Window<\/span><select/);
    expect(html).toMatch(/<th scope="col">Growth \(1 hour\)<\/th>/);
    expect(STABLECOINS_UNSET).toBe('indexer.stablecoins_unset');
    expect(STOCKS_BLOCKER).toBe('licence');
  });
});
