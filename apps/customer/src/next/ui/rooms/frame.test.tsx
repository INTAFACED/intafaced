// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import type { MoreRoom } from '../../plug/more.ts';
import { screen, useStands } from './frame.tsx';
import type { ScreenProps } from './screen.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;

// Catches: a payment or refund that still leaves by a late yes in MetaMask, because the room they left only rests behind the next one.
it('whoever goes to another part or another room has left what their wallet still asks', async () => {
  const leaveAsked = vi.fn(),
    plug = partial<Plug>({ pay: partial<Plug['pay']>({ leaveAsked }) }),
    root = createRoot(document.createElement('div')),
    Rooms = ({ at }: { at: string | null }) => <>{useStands({}, { plug, at, to: vi.fn(), door: vi.fn() }, () => null).inside}</>,
    goes = (at: string | null) => act(async () => root.render(<Rooms at={at} />));
  await goes('get-paid/paid-a');
  await goes('get-paid/paid-a');
  expect(leaveAsked).not.toHaveBeenCalled();
  await goes('get-paid');
  expect(leaveAsked).toHaveBeenCalledTimes(1);
  await goes(null);
  expect(leaveAsked).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
});

// Catches: somebody who left while MetaMask asked about a new link, and is taken back to that link a moment later.
it('what a press ends in moves only whoever still stands where they pressed', async () => {
  const to = vi.fn(),
    answers: (() => void)[] = [],
    Asks = (props: ScreenProps): JSX.Element => (
      <button type="button" onClick={() => void new Promise<void>((done) => answers.push(done)).then(() => props.to('link-a'))}>
        Create
      </button>
    ),
    all = { 'get-paid': screen<unknown>(async () => Asks) },
    plug = partial<Plug>({
      pay: partial<Plug['pay']>({ leaveAsked: vi.fn() }),
      more: partial<NonNullable<Plug['more']>>({
        rooms: still({ is: 'known', value: [partial<MoreRoom>({ name: 'get-paid', title: 'Get paid' })], at: 1 }),
        part: async () => ({}),
      }),
    }),
    host = document.createElement('div'),
    Rooms = ({ at }: { at: string | null }) => <>{useStands(all, { plug, at, to, door: vi.fn() }, () => null).inside}</>;
  for (const [goes, moved] of [
    ['get-paid/invoice', 1],
    ['get-paid', 0],
    [null, 0],
    ['gone', 0],
  ] as const) {
    const root = createRoot(host);
    to.mockClear();
    await act(async () => root.render(<Rooms at="get-paid/invoice" />));
    await act(async () => host.querySelector('button')!.click());
    await act(async () => root.render(goes === 'gone' ? null : <Rooms at={goes} />));
    await act(async () => answers.pop()!());
    expect(to, String(goes)).toHaveBeenCalledTimes(moved);
    await act(async () => root.unmount());
  }
});
