import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { MemorySupportStore, PostgresSupportStore } from './store.js';
import { SupportService } from './support-service.js';

function fakeSql(handler: (query: string) => unknown[]): { sql: Sql; queries: () => number } {
  let count = 0;
  const tag = (strings: TemplateStringsArray) => {
    count += 1;
    return Promise.resolve(handler(strings.join('?')));
  };
  const fn = Object.assign(tag, {
    begin: async <T>(cb: (tx: unknown) => Promise<T>) => cb(fn),
    json: (v: unknown) => v,
  });
  return { sql: fn as never, queries: () => count };
}

describe('svc-support KB cache and non-blocking search miss logging', () => {
  it('PostgresSupportStore caches listPublishedKb/getPublishedKb across audiences and invalidates on write or TTL expiry', async () => {
    let now = 1_000;
    const rows = [
      {
        id: 'kb-pub',
        title_key: 'support.kb.pub.title',
        body_key: 'support.kb.pub.body',
        revision: 1,
        published: true,
        updated_at: new Date('2026-01-01T00:00:00Z'),
        category: null,
        tags: null,
        audience: 'public',
        title: null,
        body: null,
        language: null,
        section_id: null,
      },
      {
        id: 'kb-staff',
        title_key: 'support.kb.staff.title',
        body_key: 'support.kb.staff.body',
        revision: 1,
        published: true,
        updated_at: new Date('2026-01-01T00:00:00Z'),
        category: null,
        tags: null,
        audience: 'staff',
        title: null,
        body: null,
        language: null,
        section_id: null,
      },
    ];
    const { sql, queries } = fakeSql(() => rows);
    const store = new PostgresSupportStore(sql, { nowMs: () => now });

    const [pub, all] = await Promise.all([store.listPublishedKb({ audiences: ['public'] }), store.listPublishedKb()]);
    expect(pub.map((a) => a.id)).toEqual(['kb-pub']);
    expect(all.map((a) => a.id)).toEqual(['kb-pub', 'kb-staff']);
    expect((await store.getPublishedKb('kb-pub'))?.id).toBe('kb-pub');
    expect(await store.listPublishedKb({ limit: 1 })).toHaveLength(1);
    expect(queries()).toBe(1);

    store.invalidateKbCache();
    await store.listPublishedKb({ audiences: ['public'] });
    expect(queries()).toBe(2);

    now += 11_000;
    await store.listPublishedKb({ audiences: ['public'] });
    expect(queries()).toBe(3);
  });

  it('SupportService.searchKb returns without waiting for recordSearchMiss while kbSearchMisses flushes pending writes', async () => {
    let releaseMiss: (() => void) | undefined;
    class SlowMissStore extends MemorySupportStore {
      override async recordSearchMiss(input: { query: string; at: string }): Promise<void> {
        await new Promise<void>((r) => {
          releaseMiss = r;
        });
        await super.recordSearchMiss(input);
      }
    }
    const support = new SupportService(new SlowMissStore());

    const hits = await support.searchKb('unmatched query', { limit: 10 });
    expect(hits).toEqual([]);
    expect(releaseMiss).toBeDefined();

    const missesPromise = support.kbSearchMisses({ limit: 10 });
    releaseMiss?.();
    const misses = await missesPromise;
    expect(misses.map((m) => m.query)).toEqual(['unmatched query']);
  });
});
