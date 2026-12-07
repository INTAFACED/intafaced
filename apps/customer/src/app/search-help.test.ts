import { describe, expect, it, vi } from 'vitest';
import { SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { helpRows, searchHelp } from './search-help';

const article = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  titleKey: 'support.kb.account_access.title',
  bodyKey: 'b',
  version: 2,
  ...extra,
});
const signal = new AbortController().signal;
const fake = (answer: unknown) => {
  const query = vi.fn(async () => answer);
  return { query, api: { call: query } as never };
};
const answering = (data: unknown) => fake({ ok: true as const, data });

describe('help results in the header search', () => {
  it('keeps published articles with a published title, in order, up to the limit', () => {
    const rows = helpRows(
      [
        article('kb-a'),
        article('kb-b', { published: false }),
        article('kb-c', { titleKey: 'not.a.key' }),
        article('kb-d'),
        article('kb-e'),
      ],
      2,
      false,
    );
    expect(rows.map((row) => row.id)).toEqual(['kb-a', 'kb-d']);
    expect(rows[0]).toMatchObject({ title: 'Sign-in and account access', lang: 'en', href: expect.stringContaining('kb-a') });
  });

  it('leaves out articles about features this release does not offer when those rooms are hidden', () => {
    const articles = [article('kb-paper-vs-live'), article('kb-deposit-withdraw-honest'), article('kb-other')];
    expect(helpRows(articles, 10, true).map((row) => row.id)).toEqual(['kb-other']);
    expect(helpRows(articles, 10, false)).toHaveLength(3);
  });

  it('asks for exactly the limit and returns the rows', async () => {
    const { api, query } = answering([article('kb-a'), article('kb-b')]);
    const state = await searchHelp(api, '  dust ', 1, signal, false);
    expect(query).toHaveBeenCalledWith(SUPPORT_SEARCH_KB, { q: 'dust', limit: 1 }, { signal });
    expect(SUPPORT_SEARCH_KB).toMatchObject({ module: 'support', path: 'searchKb' });
    expect(state).toMatchObject({ status: 'ready', rows: [{ id: 'kb-a' }] });
  });

  it('reports a refused or lost answer as failed and does not retry', async () => {
    const { api, query } = fake({ ok: false });
    expect(await searchHelp(api, 'dust', 3, signal)).toEqual({ status: 'failed' });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
