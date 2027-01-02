// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { Group, GroupPage, GroupPages, GroupPart, GroupResults, HowTheyTrade } from '../../../plug/rooms/group.ts';
import { cell } from '../../../live/cell.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Inside } from './inside.tsx';
import { AroundIs, leftOut, type BoxProps } from './page.tsx';
import type { AtInvite } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const CODE = 'F3VgSKeCTZf1anc5',
  GROUP: Group = {
    code: CODE,
    name: 'Night desk',
    ledBy: '@nightdesk',
    leader: '0x2222222222222222222222222222222222222222',
    version: 1,
    cost: { exchange: '0.00045', leader: '0.00003', ours: '0.00002', alone: '0.00005', most: '0.0002' },
  },
  PAGE: GroupPage = {
    code: CODE,
    name: 'Night desk',
    ledBy: '@nightdesk',
    leads: false,
    members: null,
    version: 0,
    markets: [],
    sessions: [],
    scans: [],
    desk: null,
    results: false,
  },
  RESULTS: GroupResults = {
    venue: 'Hyperliquid',
    from: '2026-10-04T00:00:00.000Z',
    asOf: '2027-01-02T00:00:00.000Z',
    closed: 5,
    won: 1,
    lost: 3,
    even: 0,
    unknown: 1,
    net: '-120.5',
    gains: '40',
    losses: '-160.5',
    best: '40',
    worst: '-100',
    rest: { open: 1, earlier: 1, taken: null, running: '-12' },
    days: [{ day: '2026-12-30', closed: 5, unknown: 1, net: '-120.5' }],
    trades: [
      { market: 'ETH-PERP', side: 'short', openedAt: '2026-12-29T10:00:00.000Z', closedAt: '2026-12-30T10:00:00.000Z', net: '-100' },
      { market: 'SOL-PERP', side: 'long', openedAt: '2026-12-29T11:00:00.000Z', closedAt: '2026-12-30T11:00:00.000Z', net: null },
    ],
  };
let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="at"></div>';
  root = createRoot(document.getElementById('at')!);
});
afterEach(() => act(() => root.unmount()));
const Box = ({ title, more, children }: BoxProps): JSX.Element => (
  <section className="gp-box" aria-label={title}>
    {more}
    {children}
  </section>
);
async function stands(page: GroupPage | null, how: HowTheyTrade, leads = false) {
  const change = vi.fn<GroupPages['change']>(async () => null),
    now = cell<GroupPage | null>(known(page)),
    pages = partial<GroupPages>({ page: () => now, results: () => still(known(how)), look: () => {}, change }),
    engine = partial<GroupPart>({ pages: async () => pages }),
    at = partial<AtInvite>({
      code: CODE,
      leads,
      isIn: !leads,
      led: [],
      mine: known(leads ? null : GROUP),
      group: GROUP,
      newer: false,
      other: null,
      free: null,
    }),
    plug = partial<Plug>({
      who: still(known({ as: 'person' } as never)),
      markets: still(known([])),
      quotes: still(known({})),
      watchlist: { ...still(known([])), set: () => {} } as never,
    });
  await act(async () =>
    root.render(
      <HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug })}>
        <AroundIs value={{ Box, market: () => {}, desk: () => {} }}>
          <Inside
            {...{ engine, at }}
            to={() => {}}
            door={() => {}}
            lay={({ over, first, middle, last, foot }) => (
              <>
                {over}
                {first}
                {middle}
                {last}
                {foot}
              </>
            )}
            invite={() => <p>The invitation</p>}
          />
        </AroundIs>
      </HouseIs>,
    ),
  );
  return {
    change,
    pages: { set: (next: GroupPage) => now.set(known(next)) },
    all: document.body.textContent ?? '',
    buttons: [...document.querySelectorAll('button')].map((b) => b.textContent ?? ''),
  };
}

// Catches: a page that promises something where its leader has put nothing, and results told as zero where they are hidden.
it('is honest about a group that has nothing yet', async () => {
  const { all } = await stands(PAGE, { shown: false, results: null });
  expect(all).toContain('Nothing here yet. @nightdesk hasn’t shared anything.');
  expect(all).toContain('@nightdesk doesn’t show their results.');
  expect(all).not.toContain('$0.00');
});
// Catches: wins alone, or trades that are left out without a word.
it('tells losses like wins, and what isn’t in the sum', async () => {
  const { all } = await stands({ ...PAGE, results: true }, { shown: true, results: RESULTS });
  for (const said of ['5 closed trades', '−$120.50', '−$160.50', '+$40.00', '−$100.00', 'Unknown', '4 Oct']) expect(all).toContain(said);
  expect(leftOut(RESULTS)).toEqual([
    '1 closed trade can’t be worked out and is in no sum.',
    '1 trade still open, not counted: −$12.00 now.',
    '1 trade opened before this time, not counted.',
    'What those cost or brought so far isn’t known.',
  ]);
});
// Catches: the controls of a leader in the hands of a member.
it('lets only its leader change it', async () => {
  const member = await stands({ ...PAGE, markets: ['BTC-PERP'] }, { shown: false, results: null });
  expect(member.buttons).not.toContain('Show to members');
  expect(document.querySelector('[aria-label^="Remove"]')).toBeNull();
  await act(() => root.unmount());
  root = createRoot(document.getElementById('at')!);
  const leader = await stands({ ...PAGE, leads: true, members: 2, markets: ['BTC-PERP'] }, { shown: false, results: RESULTS }, true);
  expect(leader.all).toContain('2 members');
  expect(leader.all).toContain('Only you see this.');
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Show to members')!.click());
  expect(leader.change).toHaveBeenCalledWith(expect.objectContaining({ code: CODE }), { results: true });
});
// Catches: a page that stays open for somebody who is out of the group by now.
it('falls back to the invitation once the service knows no page for them', async () => {
  expect((await stands(null, { shown: false, results: null })).all).toBe('The invitation');
});
// Catches: somebody at the keyboard who removes one market and is thrown back to the top of the page, so that the next Enter meets something else.
it('puts the focus on the next market once one is removed', async () => {
  const { change, pages } = await stands(
      { ...PAGE, leads: true, markets: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'] },
      { shown: false, results: null },
      true,
    ),
    off = (id: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[aria-label="Remove ${id}"]`)!,
    rests = (): Promise<void> => act(async () => void (await new Promise((ok) => setTimeout(ok, 200))));
  change.mockImplementation(async (page, next) => (pages.set({ ...page, ...next }), null));
  off('ETH-PERP').focus();
  await act(async () => off('ETH-PERP').click());
  await rests();
  expect(off('ETH-PERP')).toBeNull();
  expect(document.activeElement).toBe(off('SOL-PERP'));
  await act(async () => off('SOL-PERP').click());
  await rests();
  expect(document.activeElement).toBe(off('BTC-PERP'));
});
