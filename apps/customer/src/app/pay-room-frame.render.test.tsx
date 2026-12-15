// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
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

const OLD_NAME =
  /--(?:color-[a-z0-9-]+|font-sans|text-1[458]|spacing-[a-z0-9-]+|if-(?:text|leading|font|r|fg|bg|line|lime|up|down|warn|error|panel|field|hover|raised|focus|accent|grid|overlay|popover|menu|tooltip|scrim|base|ma|alloc|vol|on|pill)(?:-[a-z0-9-]+)?)(?![a-z0-9-])/g;

const SHEETS = [
  'src/features/pay/pay.css',
  'src/features/pay/portal/portal.css',
  'src/features/pay/portal/chrome/chrome.css',
  'src/features/pay/portal/home-layout/home-layout.css',
  'src/features/pay/portal/payments/payments.css',
  'src/features/pay/portal/settings/account/account.css',
];

describe('the merchant portal renders on the kit, outside the older wrapper', () => {
  for (const path of ['/pay/merchant', '/pay/onboarding', '/pay/settings/profile']) {
    it(`${path} draws in .pay-room with no .legacy-room or .if-business around it`, async () => {
      const main = await open(path, '.pay-room');
      expect(main.querySelector('.legacy-room, .if-business')).toBeNull();
    }, 90_000);
  }

  it('person-to-person uses the customer APP frame without a desk or merchant wrapper', async () => {
    const main = await open('/p2p', '.app-scope[data-system="app"]');
    expect(main.querySelector('.desk-room, .pay-room, .legacy-room, .if-business')).toBeNull();
  }, 90_000);

  for (const sheet of SHEETS)
    it(`${sheet} reads no old token name`, () => {
      const names = readFileSync(sheet, 'utf8').match(OLD_NAME) ?? [];
      expect(names).toEqual([]);
    });
});
