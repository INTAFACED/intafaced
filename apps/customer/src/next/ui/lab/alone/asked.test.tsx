// @vitest-environment happy-dom
/** Search's way to everything that trades without somebody. The room's file loads only when it is first needed, so the first ask is older than the file. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Plug } from '../../../plug.ts';
import type { AlonePart } from '../../../plug/alone.ts';
import type { LabPart } from '../../../plug/lab.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const LOADING = still<never>({ is: 'loading' });
const CANDLES = { ...LOADING, older: async (): Promise<boolean> => false };
const plug = partial<Plug>({
  who: LOADING,
  account: LOADING,
  markets: LOADING,
  candles: () => CANDLES,
  lab: partial<LabPart>({ waits: LOADING, unfinished: LOADING, ideas: LOADING, turn: LOADING, carry: () => {}, carried: () => '' }),
  alone: partial<AlonePart>({ may: LOADING, now: LOADING, runs: LOADING }),
});
const nothing = (): void => {};
const ROOMS: Record<string, () => Promise<JSX.Element>> = {
  laptop: async () => {
    const { LabRoom } = await import('../index.tsx');
    return <LabRoom plug={plug} door={nothing} />;
  },
  phone: async () => {
    const { LabPhone } = await import('../phone.tsx');
    return <LabPhone plug={plug} door={nothing} back={nothing} />;
  },
};
const LIST = 'What trades without you';

let root: Root, box: HTMLElement;
const show = (room: JSX.Element): Promise<void> => act(async () => root.render(room));
beforeEach(() => {
  // As after a fresh load of the page: nobody asked, and no file of the room is there.
  vi.resetModules();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});

for (const [size, open] of Object.entries(ROOMS)) {
  it(`opens the list on the first ask after a load, before the room was ever there (${size})`, async () => {
    (await import('../../../base/alone-of.ts')).aloneAsked.ask();
    await show(await open());
    expect(box.textContent).toContain(LIST);
  });

  it(`opens the list again on the next ask, and on no visit without one (${size})`, async () => {
    const { aloneAsked } = await import('../../../base/alone-of.ts'),
      room = await open();
    await show(room);
    expect(box.textContent).not.toContain(LIST);
    for (let ask = 0; ask < 2; ask++) {
      await act(async () => aloneAsked.ask());
      expect(box.textContent).toContain(LIST);
      await act(async () => box.querySelector<HTMLElement>('.back-to')!.click());
      expect(box.textContent).not.toContain(LIST);
    }
    // Somebody else's room, made anew: the ask was answered already.
    await show(<div key="gone" />);
    await show(room);
    expect(box.textContent).not.toContain(LIST);
  });
}
