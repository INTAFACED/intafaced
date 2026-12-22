// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TestSessionProvider } from '../session';
import { MoreRoutes } from './MoreRoutes';

const pending = () => new Promise(() => undefined);
const api = { query: pending, mutate: pending, call: pending, rest: pending };

const page = (path: string) => {
  history.replaceState(null, '', '/');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: null, session: null, api }}>
        <MoreRoutes path={path} />
      </TestSessionProvider>,
    ),
  );
  const html = host.innerHTML;
  act(() => root.unmount());
  host.remove();
  return html;
};

describe('More room sections and records (MC-order-01)', () => {
  it("opens each section address on its own tab, not on the room's first one (Phantom 24 Oct)", () => {
    const selected = (html: string) => [...html.matchAll(/aria-(?:pressed="true"|current="page")[^>]*>([^<]*)</g)].map((hit) => hit[1]);
    expect(selected(page('/mining'))).toEqual(['Overview']);
    for (const [path, tab] of [
      ['/mining/workers', 'Workers'],
      ['/mining/rewards', 'Rewards'],
      ['/mining/status', 'Pool status'],
    ] as const) {
      expect(selected(page(path)), path).toEqual([tab]);
    }
    expect(selected(page('/mining/workers?simulated=true'))).toEqual(['Workers']);
  });
});
