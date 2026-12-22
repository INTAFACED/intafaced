import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { appPath } from '../beta-links';
import { betaRoomList, type BetaRooms } from '../beta-volt';
import { betaHidden } from '../feature-registry';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { rawCustomerText } from './customer-words';
import { looseWords } from './fixtures/beta-dropped-words';
import { FROZEN, renderPart } from './harness';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'], now: FROZEN });

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
const routes: string[] = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { sweepRoutes } from '../../tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
    ],
    { encoding: 'utf8' },
  ),
);
vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
const shown = routes.filter((route) => !betaHidden(route.split('?')[0]!));
const PIECES = 3;

export function betaLinks(k: number) {
  describe("the beta's rooms finish loading, link to no room the beta hides and show no raw id", () => {
    if (k === 1) it('leaves rooms to draw', () => expect(shown.length).toBeGreaterThan(50));

    it.each(shown.filter((_, i) => i % PIECES === k - 1))(
      '%s',
      async (route) => {
        vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
        const html = await renderPart({ name: route, route });
        expect(html, `${route} never finished loading`).not.toContain('<!-- never settled -->');
        expect(rawCustomerText(route, html), `${route} shows text no customer should read`).toEqual([]);
        const hrefs = [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((match) => match[1]!.replaceAll('&amp;', '&'));
        const dead = hrefs.filter((href) => {
          const path = appPath(href);
          return path !== undefined && betaHidden(path);
        });
        expect(dead, `${route} links to rooms the beta hides`).toEqual([]);
        expect(looseWords(html), `${route} keeps the words beside a link the beta drops`).toEqual([]);
      },
      120_000,
    );
  });
}
