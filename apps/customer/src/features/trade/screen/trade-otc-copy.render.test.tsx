// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusBanner } from '../../charts';
import type { DataStatus } from '../../charts';
import { TestSessionProvider } from '../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../../app/feature-registry', async (original) => {
  const real = await original<typeof import('../../../app/feature-registry')>();
  return { ...real, isDevBuild: () => false };
});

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
  act(() => mounted.render(<TestSessionProvider value={{ userId: 'u-1', api: {} }}>{node}</TestSessionProvider>));
}

describe('Trade and OTC customer copy (#6177)', () => {
  it('/charts delayed banner explains the delay in plain wording without boundary or data class jargon', () => {
    const delayed: DataStatus = {
      chip: 'delayed',
      feed: 'connected',
      ageSeconds: 354,
      feedAgeSeconds: 1,
      lastTradeMs: 0,
      state: 'OPEN',
      stateSinceMs: null,
      thresholdSeconds: 30,
      delayedBy: 'age',
      staleBy: null,
      staleAgeSeconds: 35,
      feedStoppedAtMs: null,
      stoppedAgeSeconds: null,
      orderEntry: 'open',
      test: false,
    };
    render(<StatusBanner status={delayed} format={() => 'T'} />);
    const text = host.textContent ?? '';
    expect(text).not.toContain('boundary on a real-time market');
    expect(text).toContain('354 s ago');
    expect(text).toContain('30 s');
  });
});
