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
      ['/mining/shares', 'Shares'],
      ['/mining/rewards', 'Rewards'],
      ['/mining/status', 'Pool status'],
      ['/launch/new', 'Issuer journey'],
      ['/launch/check', 'Pre-listing check'],
      ['/launch/requirements', 'Requirements'],
      ['/token/governance', 'Governance'],
      ['/token/economy', 'Economy'],
      ['/token/burn', 'Burn'],
    ] as const) {
      expect(selected(page(path)), path).toEqual([tab]);
    }
    expect(selected(page('/mining/workers?simulated=true'))).toEqual(['Workers']);
  });

  it("draws the launch rooms' section tabs in the room's section slot, full width, never inside a narrow step or reading column (#11454)", () => {
    for (const path of ['/launch/new', '/launch/check', '/launch/requirements']) {
      const html = page(path);
      const slot = html.indexOf('class="lt-room-section"');
      const tabs = html.indexOf('aria-label="Launch sections"');
      const firstRegion = html.indexOf('data-region=');
      expect(slot, path).toBeGreaterThan(-1);
      expect(tabs, path).toBeGreaterThan(slot);
      expect(tabs, path).toBeLessThan(firstRegion);
    }
  });

  it('keeps the hooks J-more-catalogue-15 #1 finds /predict by, and its blockers word for word', () => {
    const html = page('/predict');
    expect(html).toContain('data-template="catalogue"');
    for (const id of ['prediction-catalogue', 'prediction-blocker', 'prediction-room-review', 'prediction-ticket-blocker'])
      expect(html, id).toContain(`data-testid="${id}"`);
    expect(html).toContain('data-not-connected="owner.decision"');
    expect(html).toContain('Listed questions');
  });
});
