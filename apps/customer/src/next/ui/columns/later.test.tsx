// @vitest-environment happy-dom
/** A part of the app whose files come later: a lost connection costs that part alone, and it opens once the line is back. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { later, useIntent, type Later } from './later.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stopped = vi.hoisted(() => vi.fn(async (_why: unknown, _step?: () => void) => undefined));
vi.mock('../../../app/stopped.ts', () => ({ stopped }));

interface P {
  words: string;
  shut(): void;
}
const Page = ({ words }: P): JSX.Element => <article>{words}</article>,
  lost = new TypeError('TEST: Failed to fetch dynamically imported module');
let root: Root, box: HTMLElement;
beforeEach(() => {
  vi.stubGlobal('reportError', vi.fn());
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const press = (words: string): Promise<void> =>
  act(async () => {
    const b = [...box.querySelectorAll('button')].find((x) => x.textContent === words)!;
    b.focus();
    b.click();
  });
/** A room with one press that lays the part over it. As the phone does it, the room rests meanwhile. */
function Room({ Part }: { Part: Later<P> }): JSX.Element {
  const [on, set] = useState(false);
  return (
    <>
      <main inert={on}>
        <button type="button" onClick={() => set(true)}>
          Open
        </button>
      </main>
      {on ? <Part words="Here it is" shut={() => set(false)} /> : null}
    </>
  );
}
const draw = (Part: Later<P>): void => act(() => root.render(<Room Part={Part} />));

/** So long until it asks once more by itself. */
const moment = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });

// Catches: "This page didn’t come" and a press for somebody whose line dropped for one moment (seen by the night's automatic traders).
test('files that were dropped once come by themselves, and nobody hears of it', async () => {
  vi.useFakeTimers();
  const load = vi.fn().mockRejectedValueOnce(lost).mockResolvedValue(Page);
  draw(later<P>(load, (p) => p.shut));
  await press('Open');
  expect(box.querySelector('[role=status]')?.textContent).toBe('Opening…');
  await moment();
  expect(box.querySelector('article')?.textContent).toBe('Here it is');
  expect(reportError).not.toHaveBeenCalled();
});

test('put away before that, it asks for nothing more', async () => {
  vi.useFakeTimers();
  const load = vi.fn().mockRejectedValue(lost);
  draw(later<P>(load, (p) => p.shut));
  await press('Open');
  await press('Close');
  await moment();
  expect(load).toHaveBeenCalledTimes(1);
});

// Catches: one file that didn't come took Home away with it, or stayed lost until the whole page was loaded again.
test('files that did not come leave the rest standing, and the next press brings them', async () => {
  vi.useFakeTimers();
  const load = vi.fn().mockRejectedValueOnce(lost).mockRejectedValueOnce(lost).mockResolvedValue(Page),
    Part = later<P>(load, (p) => p.shut);
  draw(Part);
  await press('Open');
  await moment();
  expect(box.querySelector('main')).not.toBeNull();
  expect(box.querySelector('[role=alert]')?.textContent).toBe('This page didn’t come. The rest goes on.');
  expect(load).toHaveBeenCalledTimes(2);
  await press('Open it again');
  expect(load).toHaveBeenCalledTimes(3);
  expect(box.querySelector('article')?.textContent).toBe('Here it is');
  expect(box.querySelector('main')).not.toBeNull();
  expect(box.querySelector('.broken')).toBeNull();
  expect(stopped).not.toHaveBeenCalled();
});

// Catches: a hand that only came near lost the files for good, or was told about it.
test('a failure ahead of time is quiet, and opening it asks anew', async () => {
  const load = vi.fn().mockRejectedValueOnce(lost).mockResolvedValue(Page),
    Part = later<P>(load, (p) => p.shut);
  await act(async () => Part.near());
  draw(Part);
  await press('Open');
  expect(load).toHaveBeenCalledTimes(2);
  expect(box.querySelector('article')).not.toBeNull();
});

// Catches: an empty page for a third of a second though the files are in hand, and the same files asked for twice.
test('what is here already stands in the same draw', async () => {
  const load = vi.fn().mockResolvedValue(Page),
    Part = later<P>(load, (p) => p.shut);
  await Promise.all([Part.prefetch(), Part.prefetch()]);
  draw(Part);
  act(() => box.querySelector('button')!.click());
  expect(box.querySelector('article')?.textContent).toBe('Here it is');
  expect(load).toHaveBeenCalledTimes(1);
});

// Catches: a page that rests under something that isn't there yet, with no way out of it and the focus lost.
test('while it is on its way it can be put away, and they are back at what they pressed', async () => {
  const Part = later<P>(
    () => new Promise(() => undefined),
    (p) => p.shut,
  );
  draw(Part);
  await press('Open');
  const wait = box.querySelector<HTMLElement>('[role=dialog]')!;
  expect(wait.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(wait);
  await press('Close');
  expect(box.querySelector('[role=dialog]')).toBeNull();
  expect(box.querySelector('main')!.hasAttribute('inert')).toBe(false);
  expect(document.activeElement?.textContent).toBe('Open');
});

// Catches: after a new version the old file is gone for good, and "Open it again" would fail for ever.
test('files that are still missing with a line start the page again, and without a line it waits in its place', async () => {
  vi.useFakeTimers();
  const Part = later<P>(
    () => Promise.reject(lost),
    (p) => p.shut,
  );
  draw(Part);
  await press('Open');
  await moment();
  const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await press('Open it again');
  expect(stopped).not.toHaveBeenCalled();
  expect(box.querySelector('[role=alert]')).not.toBeNull();
  line.mockReturnValue(true);
  await press('Open it again');
  expect(stopped).toHaveBeenCalledExactlyOnceWith(lost, expect.any(Function));
  line.mockRestore();
});

// Catches: everybody who only looked at Home downloaded the sheets too, which cost more than keeping them out had saved.
test('a page that is only looked at asks for nothing, and neither does a hand that goes past or a finger that scrolls', async () => {
  vi.useFakeTimers();
  try {
    const load = vi.fn().mockResolvedValue(Page),
      Part = later<P>(load),
      Home = (): JSX.Element => {
        useIntent(Part, 'main button');
        return (
          <main>
            <p>Only words</p>
            <button type="button">
              <b>SOL</b>
              <i>$140</i>
            </button>
          </main>
        );
      };
    act(() => root.render(<Home />));
    const at = (what: string): Element => box.querySelector(what)!,
      tell = (what: string, name: string, to: Element | null = null): void =>
        void at(what).dispatchEvent(new PointerEvent(name, { bubbles: true, relatedTarget: to })),
      pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await pass(60_000);
    tell('p', 'pointerover');
    await pass(1000);
    tell('b', 'pointerover');
    await pass(40);
    tell('b', 'pointerout', at('p'));
    await pass(1000);
    tell('b', 'pointerover');
    await pass(40);
    tell('b', 'pointercancel');
    await pass(1000);
    expect(load).not.toHaveBeenCalled();
    // From one word of a press to the next it is still the same press.
    tell('b', 'pointerover');
    await pass(50);
    tell('b', 'pointerout', at('i'));
    tell('i', 'pointerover');
    await pass(40);
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
