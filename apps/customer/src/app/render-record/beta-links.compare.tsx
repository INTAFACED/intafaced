// @vitest-environment happy-dom
/**
 * The beta's links: every room the look gate draws that the beta shows, drawn whole as the beta's build draws it
 * (the beta's list, and React's JSX runtime swapped for beta-links.ts as vite.config.ts swaps it), holds no link to a room
 * the beta hides (betaHidden: no Order 1 step shows it, switched off, or not a personal account's without the venue door), so no link
 * in the beta sends the person elsewhere or opens a room that only says it is switched off. Nor do a dropped link's own words
 * stay behind: a caption written beside the link in the same element goes with it, never left as a loose line.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { appPath, type JsxRuntime } from '../beta-links';
import { betaRoomList, type BetaRooms } from '../beta-volt';
import { betaHidden } from '../feature-registry';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { looseWords } from './fixtures/beta-dropped-words';
import { FROZEN, renderPart } from './harness';

vi.mock('react/jsx-runtime', async (original) => (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()));
vi.mock('react/jsx-dev-runtime', async (original) =>
  (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()),
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// From the look gate's frozen time, never the real one, even before the harness sets it for a part.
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

describe("the beta's rooms link to no room the beta hides", () => {
  it('leaves rooms to draw', () => expect(shown.length).toBeGreaterThan(50));

  it.each(shown)('%s', async (route) => {
    // renderPart clears every stubbed global when its part closes, so each part sets the list again.
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    const html = await renderPart({ name: route, route });
    const hrefs = [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map((match) => match[1]!.replaceAll('&amp;', '&'));
    const dead = hrefs.filter((href) => {
      const path = appPath(href);
      return path !== undefined && betaHidden(path);
    });
    expect(dead, `${route} links to rooms the beta hides`).toEqual([]);
    expect(looseWords(html), `${route} keeps the words beside a link the beta drops`).toEqual([]);
  });
});
