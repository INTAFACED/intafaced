// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from './App';
import { TestSessionProvider } from '../features/session';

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

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          api: {
            query: () => new Promise(() => undefined),
            mutate: () => new Promise(() => undefined),
            call: () => new Promise(() => undefined),
            rest: () => new Promise(() => undefined),
            canWrite: () => false,
          },
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
  return host.querySelector('main');
}

describe("the trading pages the desk holds open in the desk's frame", () => {
  it.each([
    '/trade/orders',
    `/trade/orders/0x${'ab'.repeat(16)}`,
    '/trade/orders/o1',
    '/trade/analytics/BTC-USDC',
    '/trade/analytics/BTC-PERP',
  ])('%s draws in .desk-room, not the older wrapper', async (path) => {
    const main = await open(path);
    expect(main?.querySelector('.desk-room')).not.toBeNull();
    expect(main?.querySelector('.legacy-room, .if-business')).toBeNull();
  });
});
