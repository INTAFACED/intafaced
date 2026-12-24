// @vitest-environment happy-dom
import { act, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyRoom } from './lazy-room';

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

describe('lazyRoom preload', () => {
  // Catches: preloadScreen/App preloading raw dynamic imports instead of lazyRoom.preload(), leaving `loaded === null`
  // so React.lazy suspends on navigation and incurs React 19's 300–800 ms Suspense fallback throttle.
  it('renders synchronously inside Suspense without ever showing the fallback after preload resolves', async () => {
    let fallbackShown = false;
    function Fallback() {
      fallbackShown = true;
      return <p data-testid="fallback">loading</p>;
    }
    const load = vi.fn(async () => ({
      default: function Ready({ label }: { label: string }) {
        return <p data-testid="ready">{label}</p>;
      },
    }));
    const Room = lazyRoom(load);
    await Promise.all([Room.preload(), Room.preload()]);
    expect(load).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <Suspense fallback={<Fallback />}>
          <Room label="Wallet" />
        </Suspense>,
      );
    });
    expect(fallbackShown).toBe(false);
    expect(host.querySelector('[data-testid="ready"]')?.textContent).toBe('Wallet');
  });
});
