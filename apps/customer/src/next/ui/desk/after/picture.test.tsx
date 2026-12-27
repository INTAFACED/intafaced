// @vitest-environment happy-dom
/** The window of a closed trade's picture, whose files come after the desk: held back, left meanwhile, and lost. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Live, Plug, Trade } from '../../../plug';
import { still } from '../../../base/known';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const stopped = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../../../app/stopped.ts', () => ({ stopped }));

const trade = { id: 't-1', market: 'BTC-PERP', side: 'long' } as Trade;
let root: Root;
/** So much time goes by, and every file that was asked for has come or failed. */
const later = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
  });
const windows = () => [...document.querySelectorAll('dialog')];
const word = () => document.querySelector<HTMLElement>('.pictureWord')!;
/** `asking`: what an open review asks about. The account is never read here, so nothing comes by itself. */
async function desk(files: () => Promise<void>) {
  vi.resetModules();
  const load = vi.fn(files);
  vi.doMock('./PicturePanel', async () => {
    await load();
    return { PicturePanel: () => <p className="here">The picture</p> };
  });
  const [{ Picture }, { Pulse }, core] = await Promise.all([import('./Picture'), import('./Room'), import('../core')]);
  const plug = { mode: 'practice', fills: still({ is: 'loading' }) as Live<never> } as Partial<Plug> as Plug;
  const draw = (asking: Draft | null, on = true) =>
    act(async () =>
      root.render(
        <core.Engine.Provider value={plug}>
          <core.DeskEvents.Provider value={{ limit: null, accepted: null, instruction: null, asking }}>
            <Pulse />
            {on && <Picture trade={trade} />}
          </core.DeskEvents.Provider>
        </core.Engine.Provider>,
      ),
    );
  await draw(null);
  return { load, draw };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('reportError', vi.fn());
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.doUnmock('./PicturePanel');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

// Catches: a press on "Trade picture" that shows nothing until its file is here, a double press that puts the window away or opens two, and a window that
// opens over a page somebody has left (#19726); only a file that is held back shows it.
test('a press counts at once while the file is held back, and it goes on once by itself', async () => {
  let come!: () => void;
  const { load, draw } = await desk(() => new Promise((go) => (come = go)));
  await act(async () => {
    word().click();
    word().click();
  });
  expect(windows()).toHaveLength(1);
  // The second press of a real double one lies on the window's own veil.
  await act(async () => {
    const at = { bubbles: true, clientX: -5, clientY: -5 };
    windows()[0]!.dispatchEvent(new PointerEvent('pointerdown', at));
    windows()[0]!.dispatchEvent(new MouseEvent('click', at));
  });
  expect(windows().map((w) => w.querySelector('[role=status]')?.textContent)).toEqual(['Drawing…']);

  await draw(null, false);
  expect(windows()).toHaveLength(0);
  await draw(null);
  await act(async () => word().click());
  await act(async () => come());
  await later();
  expect(windows()).toHaveLength(1);
  expect(document.querySelectorAll('.here')).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(1);
});

// Catches: a lost file that leaves "Drawing…" there for ever or takes the closed trade's line away with it (#19726).
test('a file that is lost is told in plain words, and a second try brings it', async () => {
  let lost = 2;
  await desk(async () => {
    if (lost-- > 0) throw new Error('TEST: no line');
  });
  await act(async () => word().click());
  await later(1_000);
  expect(document.querySelector('dialog [role=alert]')?.textContent).toContain('The picture didn’t load.');
  expect(word()).not.toBeNull();
  const again = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
  await act(async () => again.click());
  await later();
  expect(document.querySelector('.here')).not.toBeNull();
  expect(stopped).not.toHaveBeenCalled();
});

// Catches: a review of a close that no longer brings the picture along, so that it stands later after the close than it did (#19726).
test('it is here by the time a close is reviewed', async () => {
  const { load, draw } = await desk(async () => undefined);
  await later(5_000);
  expect(load).not.toHaveBeenCalled();
  await draw({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  await later();
  expect(load).toHaveBeenCalledTimes(1);
  act(() => word().click());
  expect(document.querySelector('.here')).not.toBeNull();
});
