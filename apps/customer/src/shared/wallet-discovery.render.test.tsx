// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useDiscoveredWallets } from './wallet-discovery';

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

const announce = () =>
  window.dispatchEvent(
    Object.assign(new Event('eip6963:announceProvider'), {
      detail: { info: { uuid: 'u1', name: 'Test wallet', rdns: 'test.wallet', icon: '' }, provider: { request: async () => null } },
    }),
  );

function Probe({ enabled }: { enabled: boolean }) {
  const { wallets, discovered } = useDiscoveredWallets(enabled);
  return <p>{`${wallets.map((w) => w.info.name).join(',')}|${discovered}`}</p>;
}

it('lists the wallets that answer the request, and is discovered once the page has loaded', () => {
  window.addEventListener('eip6963:requestProvider', announce);
  act(() => root.render(<Probe enabled />));
  window.removeEventListener('eip6963:requestProvider', announce);
  expect(host.textContent).toBe(document.readyState === 'complete' ? 'Test wallet|true' : 'Test wallet|false');
  act(() => void window.dispatchEvent(new Event('load')));
  expect(host.textContent).toBe('Test wallet|true');
});

it('looks for none when not enabled, and is discovered at once', () => {
  window.addEventListener('eip6963:requestProvider', announce);
  act(() => root.render(<Probe enabled={false} />));
  window.removeEventListener('eip6963:requestProvider', announce);
  expect(host.textContent).toBe('|true');
});
