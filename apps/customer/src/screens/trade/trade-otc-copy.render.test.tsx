// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountBadge } from './copybots/parts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../app/feature-registry', async (original) => {
  const real = await original<typeof import('../../app/feature-registry')>();
  return { ...real, isDevBuild: () => false };
});

vi.mock('./desk/data', () => ({
  useDeskApi: () => ({ preview: vi.fn(), place: vi.fn() }),
  useRefreshPrivate: () => vi.fn(),
}));

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  document.getElementById('local-test-stack-banner')?.remove();
});

function render(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(node));
}

describe('Trade and OTC customer copy (#6177)', () => {
  it('/trade/bots/grid AccountBadge never claims real orders on a test build carrying the local-test banner', () => {
    const banner = document.createElement('div');
    banner.id = 'local-test-stack-banner';
    document.body.append(banner);
    render(<AccountBadge paper={false} />);
    expect(host.textContent).toContain('TEST account: no real money');
    expect(host.textContent).not.toContain('Live account: real orders');
  });
});
