import { expect, it } from 'vitest';
import type { SignResult } from '../../../features/protocol/plain';
import type { RoomDeps } from '../rooms/index';
import { leaveAsked, pressed } from './asked';

const store = (value: string | null) => ({ read: () => value, watch: () => () => undefined });
// Catches: savings, a card or its limits changed by a late yes in MetaMask, after they had gone back.
it('every question of a room’s press ends when they leave it, and the next press asks anew', async () => {
  const heard: (boolean | undefined)[] = [],
    said: SignResult['status'][] = [],
    sign: RoomDeps['sign'] = async (_request, _chainId, _by, left): Promise<SignResult> => {
      heard.push(left?.aborted);
      return { status: 'signed', signature: '0x11' };
    },
    press = async (brought: string | null, before: () => void): Promise<void> =>
      pressed({ userId: store('me'), address: store('0x1'), brought: store(brought), sign }, async (now) => {
        before();
        said.push((await now.sign({ kind: 'message', message: 'yes' }, 1)).status);
      });
  await press('MetaMask', leaveAsked);
  await press('MetaMask', () => undefined);
  // The wallet we made asks in this page, and the hold was the yes.
  await press(null, leaveAsked);
  expect(heard).toEqual([true, false, undefined]);
  expect(said).toEqual(['rejected', 'signed', 'signed']);
});
