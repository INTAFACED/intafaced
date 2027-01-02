// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Plug } from '../../plug.ts';
import { useStands } from './frame.tsx';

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
