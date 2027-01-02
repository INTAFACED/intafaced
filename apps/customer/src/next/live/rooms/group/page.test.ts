// @vitest-environment node
import type { GroupPage } from '@intafaced/contracts/trade-group-page';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../../shared/api';

import type { Store } from '../../store';
import { createPages } from './page';
import type { PageDoor } from './page-door';

const box = <T>(first: T): Store<T> & { put(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    put(next) {
      now = next;
      for (const f of all) f();
    },
  };
};
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const silent: ApiResult<never> = { ok: false, reason: 'uncertain', message: 'No answer.' };
const CODE = 'F3VgSKeCTZf1anc5';
const PAGE: GroupPage = {
  code: CODE,
  name: 'Night desk',
  ledBy: '@nightdesk',
  leads: true,
  members: 2,
  version: 3,
  markets: ['BTC-PERP'],
  sessions: [],
  scans: [],
  desk: null,
  results: false,
};
function setUp() {
  const user = box<string | null>('u1'),
    wallet = box<string | null>('0x1111111111111111111111111111111111111111'),
    there = { page: PAGE as GroupPage | null },
    door = {
      page: vi.fn(async (): Promise<ApiResult<{ page: GroupPage | null }>> => ok({ page: there.page })),
      results: vi.fn(async () => ok({ shown: false, results: null })),
      change: vi.fn<PageDoor['change']>(async (_owner, _code, _version, change) =>
        ok({ page: (there.page = { ...there.page!, ...(change as Partial<GroupPage>), version: 4 }) }),
      ),
      start: vi.fn<PageDoor['start']>(async () => ok({ led: [{ code: CODE, name: 'Night desk' }] })),
    },
    started = vi.fn(),
    pages = createPages({
      door: async () => door,
      userId: user,
      wallet,
      open: async () => null,
      connect: async () => ({ ok: true }),
      started,
    });
  return { user, wallet, there, door, pages, started };
}
const stands = async (pages: ReturnType<typeof createPages>) => {
  pages.page(CODE).read();
  await vi.waitFor(() => expect(pages.page(CODE).read()).toMatchObject({ is: 'known' }));
  const now = pages.page(CODE).read();
  return 'value' in now ? now.value : null;
};

describe('the page of a group', () => {
  // Catches: the last person's page, or how their leader trades, in front of whoever signs in next in this browser.
  it('belongs to the person and the wallet that asked', async () => {
    const { user, wallet, there, pages, door } = setUp();
    expect(await stands(pages)).toMatchObject({ name: 'Night desk' });
    there.page = null;
    user.put('u2');
    expect(pages.page(CODE).read()).toEqual({ is: 'loading' });
    expect(pages.results(CODE).read()).toEqual({ is: 'loading' });
    expect(await stands(pages)).toBeNull();
    wallet.put('0x3333333333333333333333333333333333333333');
    expect(pages.page(CODE).read()).toEqual({ is: 'loading' });
    await stands(pages);
    expect(door.page).toHaveBeenLastCalledWith('0x3333333333333333333333333333333333333333', CODE);
  });
  // Catches: a group somebody left that goes on standing here.
  it('goes with the next look once they are out', async () => {
    const { there, pages } = setUp();
    await stands(pages);
    there.page = null;
    pages.look(CODE);
    await vi.waitFor(() => expect(pages.page(CODE).read()).toMatchObject({ is: 'known', value: null }));
  });
  // Catches: a change whose answer got lost, told as refused while it stands.
  it('reads what stands there after an answer that got lost', async () => {
    const { there, pages, door } = setUp(),
      page = (await stands(pages))!;
    door.change.mockImplementationOnce(async () => {
      there.page = { ...PAGE, markets: ['ETH-PERP'], version: 4 };
      return silent;
    });
    expect(await pages.change(page, { markets: ['ETH-PERP'] })).toHaveProperty('refused');
    expect(pages.page(CODE).read()).toMatchObject({ is: 'known', value: { markets: ['ETH-PERP'], version: 4 } });
  });
  // Catches: an older answer that comes late and takes back what was just changed.
  it('keeps a change over a look that was asked for before it', async () => {
    const { pages, door } = setUp(),
      page = (await stands(pages))!;
    let late: (x: ApiResult<{ page: GroupPage | null }>) => void = () => {};
    door.page.mockImplementationOnce(() => new Promise((done) => (late = done)));
    pages.look(CODE);
    await vi.waitFor(() => expect(door.page).toHaveBeenCalledTimes(2));
    expect(await pages.change(page, { markets: ['SOL-PERP'] })).toBeNull();
    late(ok({ page: PAGE }));
    // The look that was asked for first has ended: the next one asks anew.
    await vi.waitFor(() => {
      pages.look(CODE);
      expect(door.page).toHaveBeenCalledTimes(3);
    });
    expect(pages.page(CODE).read()).toMatchObject({ value: { markets: ['SOL-PERP'] } });
  });
});
