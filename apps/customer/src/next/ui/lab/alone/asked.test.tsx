// @vitest-environment happy-dom
/** Search's way to everything that trades without somebody. The room's file loads only when it is first needed, so the first ask is older than the file. */
import { act, type ComponentProps, type JSX } from 'react';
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
  who: still({ is: 'known', value: { as: 'person', name: null, blocked: null }, at: 0 }),
  nextDoor: still({ is: 'known', value: [{ name: 'lab' }], at: 0 }),
  account: LOADING,
  markets: LOADING,
  candles: () => CANDLES,
  lab: partial<LabPart>({
    waits: LOADING,
    goes: LOADING,
    unfinished: LOADING,
    ideas: LOADING,
    turn: LOADING,
    carry: () => {},
    carried: () => '',
  }),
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
const LIST = 'What trades without you',
  FIELD = 'textarea';
/** The two ways to the page where an idea is tested, by the name both carry. */
const WAYS: Record<string, () => Promise<() => void>> = {
  Search: async () => {
    const { labPlaces } = await import('../../../base/lab-of.ts');
    return () =>
      labPlaces(plug, { here: () => null, visit: nothing })
        .find((one) => one.id === 'lab')!
        .go();
  },
  'the door on Home': async () => {
    const [{ useDoors }, { HouseIs }] = await Promise.all([import('../../columns/doors.tsx'), import('../../columns/kit.tsx')]);
    let go = nothing;
    const Doors = (): null => ((go = useDoors(plug, nothing).find((one) => one.name === 'Backtest an idea')!.go), null),
      house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave: nothing }),
      beside = createRoot(document.createElement('div'));
    await act(async () =>
      beside.render(
        <HouseIs.Provider value={house}>
          <Doors />
        </HouseIs.Provider>,
      ),
    );
    await act(async () => beside.unmount());
    return go;
  },
};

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

  // Catches: a message about an idea that ended, whose link opens the lab or the desk and leaves somebody to look for the idea.
  it(`opens the idea that the link of a message names, also over the list (${size})`, async () => {
    const [{ aloneAsked }, { labLeads }] = await Promise.all([import('../../../base/alone-of.ts'), import('../../../base/lab-of.ts')]),
      IDEA = 'Reading what it does.';
    labLeads({ part: 'an idea' });
    await show(await open());
    expect(box.textContent).toContain(IDEA);
    await act(async () => aloneAsked.ask());
    expect(box.textContent).not.toContain(IDEA);
    await act(async () => labLeads({ part: 'an idea' }));
    expect(box.textContent).toContain(IDEA);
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

  for (const [way, find] of Object.entries(WAYS)) {
    it(`leaves the list for the idea page when ${way} is asked for it, and opens the list again after (${size})`, async () => {
      const { aloneAsked } = await import('../../../base/alone-of.ts'),
        test = await find();
      await show(await open());
      const field = box.querySelector<HTMLTextAreaElement>(FIELD)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Buy BTC when it falls 5%');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      for (let ask = 0; ask < 2; ask++) {
        await act(async () => aloneAsked.ask());
        expect(box.textContent).toContain(LIST);
        await act(async () => test());
        expect(box.textContent).not.toContain(LIST);
        // With the words they had begun to type.
        expect(box.querySelector<HTMLTextAreaElement>(FIELD)?.value).toBe('Buy BTC when it falls 5%');
      }
    });
  }

  it(`opens what was asked for last when both were asked before the room was there (${size})`, async () => {
    const { aloneAsked } = await import('../../../base/alone-of.ts'),
      test = await WAYS['Search']!();
    aloneAsked.ask();
    test();
    await show(await open());
    expect(box.textContent).not.toContain(LIST);
    test();
    await act(async () => aloneAsked.ask());
    expect(box.textContent).toContain(LIST);
  });
}
