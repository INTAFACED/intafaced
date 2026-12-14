// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import { NOTIFY_UNREAD_COUNT } from '@intafaced/contracts/notify-procedures';
import { NOTIFY_LIST } from '@intafaced/contracts/notify-notify-procedures';
import { setDefaultPoller } from '../../../data/poll';
import { TestSessionProvider } from '../../session';
import { BellPopover } from './BellPopover';

const api = {
  call: async (record: { path?: string }) => {
    if (record.path === NOTIFY_UNREAD_COUNT.path) return { ok: true, data: { count: 2 } };
    if (record.path === NOTIFY_INBOX_POLICY.path) return { ok: true, data: { pageSize: 20, unreadCap: 99 } };
    if (record.path === NOTIFY_LIST.path) return { ok: true, data: { items: [], nextCursor: null } };
    return { ok: false, reason: 'unreachable' };
  },
  rest: async () => ({ ok: true, data: [] }),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setDefaultPoller(null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('V2 BellPopover responsive solid surface and kit icon (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: BellPopover regressing back to hardcoded Tailwind w-[400px] sizing or lucide-react icons instead of the kit Icon and APP solid popover surface.
  it('removes hardcoded w-[400px] Tailwind classes and lucide-react Bell icon in favour of kit Icon and token CSS (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', api }}>
          <BellPopover path="/home" openAtStart />
        </TestSessionProvider>,
      );
    });
    const bell = document.querySelector('[data-testid="tb-bell"]');
    expect(bell?.querySelector('svg.app-ic')).not.toBeNull();
    expect(bell?.querySelector('svg.lucide')).toBeNull();
    const pop = document.querySelector('[data-testid="nf-pop"]');
    expect(pop).not.toBeNull();
    expect(pop?.className).not.toMatch(/w-\[|max-w-\[/);
    expect(pop?.querySelector('[data-system="app"].nf-pop__inner')).not.toBeNull();
  });
});
