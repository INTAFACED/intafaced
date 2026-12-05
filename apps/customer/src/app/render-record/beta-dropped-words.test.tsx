// @vitest-environment happy-dom
/**
 * Transfers and Analytics as the beta's build draws them: a way into a room the beta leaves out (Direct debits, the
 * calendar, rules and notifications, statements) goes whole, link and words, so no line stands alone under the tabs
 * reading like the caption of a tab that is not there. Every other room the beta shows: beta-links.compare.tsx.
 */
import { describe, expect, it, vi } from 'vitest';
import { type JsxRuntime } from '../beta-links';
import { betaRoomList, type BetaRooms } from '../beta-volt';
import { betaHidden } from '../feature-registry';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { looseWords } from './fixtures/beta-dropped-words';
import { renderPart } from './harness';

vi.mock('react/jsx-runtime', async (original) => (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()));
vi.mock('react/jsx-dev-runtime', async (original) =>
  (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()),
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'] });

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);

describe("the beta's Transfers and Analytics keep no words of a link the beta drops", () => {
  it('leaves Direct debits, the calendar and rules out of the beta, and Transfers too (held off the proof count)', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    expect(['/bank/direct-debits', '/bank/calendar', '/bank/rules'].map(betaHidden)).toEqual([true, true, true]);
    expect(betaHidden('/bank/transfers')).toBe(true);
    vi.unstubAllGlobals();
  });

  it.each(['/bank/transfers', '/bank/analytics'])(
    '%s',
    async (route) => {
      vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
      const html = await renderPart({ name: route, route });
      expect(html).not.toMatch(/Mandates, upcoming collections|Everything dated, by day|Payment reminders, failure notices/);
      expect(looseWords(html)).toEqual([]);
    },
    120_000,
  );
});
