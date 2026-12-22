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

describe('the Algo dev rooms open on the desk kit', () => {
  it.each(['/quant/editor', '/quant/tester', '/quant/optimise'])('%s opens in its own frame, not the older wrapper', async (path) => {
    const main = await open(path);
    expect(main?.querySelector('[data-room-blocker="quant"]')).not.toBeNull();
    expect(main?.querySelector('.legacy-room, .if-business')).toBeNull();
    expect(main?.querySelector('.algo-room')).not.toBeNull();
  });
});
