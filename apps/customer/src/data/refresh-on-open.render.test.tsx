// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Poller } from './poll';
import { useRefreshOnOpen } from './refresh-on-open';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('useRefreshOnOpen', () => {
  it('asks once when the screen opens, again for a new key, and never for null', () => {
    const refresh = vi.fn();
    const env = { poller: { refresh } as unknown as Poller };
    function Screen({ asked }: { asked: string | null }) {
      useRefreshOnOpen(env, asked);
      return null;
    }
    act(() => root.render(<Screen asked={null} />));
    expect(refresh).not.toHaveBeenCalled();
    act(() => root.render(<Screen asked="balance:u1" />));
    act(() => root.render(<Screen asked="balance:u1" />));
    expect(refresh.mock.calls).toEqual([['balance:u1']]);
    act(() => root.render(<Screen asked="balance:u2" />));
    expect(refresh.mock.calls).toEqual([['balance:u1'], ['balance:u2']]);
  });
});
