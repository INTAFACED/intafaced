// @vitest-environment happy-dom
/** Catches: Desk panel shell wrapper dropping the third `part` argument on `go('money', undefined, 'safe:wallet:...')` so clicking a safe-money / post-win Move button from Desk Positions landed on bare `/money` instead of the transfer review. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Shell, useShell } from '../core.tsx';
import { Linked } from './linked.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Trigger() {
  const { go } = useShell();
  return (
    <button type="button" onClick={() => go('money', undefined, 'safe:wallet:22.31')}>
      Move $22.31
    </button>
  );
}

describe('Desk Linked Shell.Provider', () => {
  it('forwards the third `part` argument when leaving Desk for Money safe/win transfer review', async () => {
    const parentGo = vi.fn();
    const show = vi.fn();
    const box = document.body.appendChild(document.createElement('div'));
    const root = createRoot(box);
    try {
      await act(async () =>
        root.render(
          <Shell.Provider value={{ market: 'BTC-PERP', go: parentGo } as never}>
            <Linked market="LIT-PERP" show={show}>
              <Trigger />
            </Linked>
          </Shell.Provider>,
        ),
      );
      const btn = box.querySelector('button');
      expect(btn).toBeTruthy();
      await act(async () => btn?.click());
      expect(show).not.toHaveBeenCalled();
      expect(parentGo).toHaveBeenCalledExactlyOnceWith('money', undefined, 'safe:wallet:22.31');
    } finally {
      await act(async () => root.unmount());
      box.remove();
    }
  });
});
