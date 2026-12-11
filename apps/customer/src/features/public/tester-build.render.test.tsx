// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

let host: HTMLDivElement, root: Root;

async function render(banner: boolean) {
  vi.resetModules();
  document.body.innerHTML = banner ? '<div id="local-test-stack-banner" role="status">LOCAL TEST STACK</div>' : '';
  const { TesterBuild } = await import('./TesterBuild');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<TesterBuild />));
}

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('TesterBuild', () => {
  it('on a build with no TEST banner, shows nothing', async () => {
    await render(false);
    expect(host.innerHTML).toBe('');
  });
});
