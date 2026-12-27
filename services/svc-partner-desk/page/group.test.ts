import type { DeskView } from '@intafaced/partner-desk-contract';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** The leader's room as it stands on the screen, with the service behind it played. The reader's clock is eight hours ahead of UTC. */

vi.mock('./page.js', () => ({ root: null, go: vi.fn(), lines: vi.fn(), reach: vi.fn(), toTheName: vi.fn() }));

const LEADER = `0x${'1'.repeat(40)}`;
const desk = (openedAt: string, next: string): Partial<DeskView> => ({
  id: 'one',
  name: 'Night Owls',
  leader: LEADER,
  inviteCode: 'owls',
  openedAt,
  terms: { feePercent: '0.05%', feePerThousandDollars: '0.5', maximumFeePercent: '0.05%', recipients: [] } as never,
  members: [],
  group: { members: 0, feeSigned: 0, trading: 0 },
  joinedFrom: [],
  earned: { today: { about: null, until: null, words: '' }, month: '0', total: '0', madeUp: '0', closedDays: 0, lastClosedDay: null },
  leaderPart: null,
  closeToday: { state: 'ready', upTo: null, waitsUntil: null, next },
  madeUp: null,
});

beforeEach(() => {
  for (const [local, utc] of [
    ['getHours', 'getUTCHours'],
    ['getDate', 'getUTCDate'],
    ['getMonth', 'getUTCMonth'],
  ] as const)
    vi.spyOn(Date.prototype, local).mockImplementation(function (this: Date) {
      return new Date(this.getTime() + 8 * 3_600_000)[utc]();
    });
  vi.useFakeTimers({ toFake: ['Date'] });
  const window = new Window({ url: 'https://partner.test/' });
  // A browser's tree without a layout has no sizes, and nothing is drawn into a box without one.
  for (const side of ['clientWidth', 'clientHeight']) Object.defineProperty(window.HTMLElement.prototype, side, { value: 600 });
  for (const name of ['document', 'location', 'localStorage', 'ResizeObserver', 'requestAnimationFrame'])
    vi.stubGlobal(name, Reflect.get(window, name));
  vi.stubGlobal('window', window);
  vi.stubGlobal('innerWidth', 1440);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

/** What the headline and the line of the first day say. */
async function words(now: string, group: Partial<DeskView>): Promise<{ headline: string; line: string }> {
  vi.setSystemTime(new Date(now));
  vi.stubGlobal('fetch', async (path: string) =>
    Response.json(path.includes('/statement') ? { state: 'open' } : path === '/v1/me' ? { desks: [] } : group),
  );
  const { makeGroup } = (await import('./group.js')) as { makeGroup(): { el: HTMLElement; show(): Promise<void> } };
  const { state } = (await import('./shared.js')) as { state: { room: string; desk: string } };
  const { person } = await import('./person.js');
  Object.assign(state, { room: 'group', desk: 'one' });
  Object.assign(person, { wallet: { address: LEADER } });
  const room = makeGroup();
  await room.show();
  const drawn = [...room.el.querySelectorAll('.h-two text')].map((t) => t.textContent);
  return { headline: room.el.querySelector('.h-head p')!.textContent, line: drawn.find((t) => /^about \d/.test(t))! };
}

// Catches: "about 09:00 tomorrow" over "about 09:00, within the hour" while the day that just ended waits for its count (#19300); both are
// plain text from two places, so no type, schema or lint sees that they differ.
it.each([
  ['before the day ends', '2026-12-26T23:30:00Z', '2026-12-26', 'about 09:00', 'about 09:00, in 1 hour'],
  ['just after it ended, not counted yet', '2026-12-27T00:18:00Z', '2026-12-26', 'about 09:00', 'about 09:00, within the hour'],
  ['nobody traded on it, so today is the first', '2026-12-27T00:18:00Z', '2026-12-27', 'about 09:00 tomorrow', 'about 09:00, in 24 hours'],
])('the headline and the line name the same first count: %s', async (_, now, next, headline, line) => {
  expect(await words(now, desk('2026-12-26T22:00:00.000Z', next))).toEqual({ headline: `Counted when the day closes, ${headline}`, line });
});

// Catches: a group in which nobody has traded for days, where the first count is said to be one that has long gone by.
it('without a close by hand, the count that both name is still to come', async () => {
  const group = { ...desk('2026-12-20T22:00:00.000Z', ''), closeToday: null };
  expect(await words('2026-12-27T05:00:00Z', group)).toEqual({
    headline: 'Counted when the day closes, about 09:00 tomorrow',
    line: 'about 09:00, in 20 hours',
  });
});
