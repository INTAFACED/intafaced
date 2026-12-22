// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const SUPPORT = '[data-room="support"], .support-room';

async function open(path: string, drawn: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          session: { userId: '11111111-1111-4111-8111-111111111111' },
          userId: '11111111-1111-4111-8111-111111111111',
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
  await vi.waitFor(() => expect(host.querySelector(`main ${drawn}`), host.querySelector('main')?.outerHTML.slice(0, 400)).not.toBeNull(), {
    timeout: 60_000,
  });
  return host.querySelector('main')!;
}

describe('the Support room renders outside the old wrapper (#13994)', () => {
  for (const path of ['/support', '/support/new', '/support/tickets', '/support/chat']) {
    it(`${path} draws the Support room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, SUPPORT);
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
      expect(main.querySelector(SUPPORT)?.closest('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  it('a page that is no room draws the Not found card, not this room', async () => {
    const main = await open('/no-such-room', '[data-testid="not-found"]');
    expect(main.querySelector(SUPPORT)).toBeNull();
  }, 90_000);
});
