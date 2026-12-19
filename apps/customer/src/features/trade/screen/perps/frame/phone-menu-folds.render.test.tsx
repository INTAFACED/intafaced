// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskParts } from '../../futures/VenueFuturesDesk';
import { DeskSettingsProvider, type DeskSettingsRecord } from '../desk-settings';
import { TopBar } from './TopBar';
import { preloadSettingsDialogs } from '../DeskSettings';
import { TestSessionProvider } from '../../../../session';

await preloadSettingsDialogs();

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const layer = createRef<HTMLDivElement>();
const record: DeskSettingsRecord = { record: { status: 'ready', value: {} }, change: async () => ({ ok: true }) };
const parts: Pick<DeskParts, 'status' | 'owner' | 'perps' | 'choose'> = {
  perps: [],
  choose: () => undefined,
  status: {
    enabled: true,
    available: true,
    venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
    chainId: 84532,
    builder: null,
    test: true,
    routes: false,
  },
  owner: null,
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <TestSessionProvider
        value={{ api: { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) }, userId: 'u-1' }}
      >
        <div className="pd" ref={layer}>
          <DeskSettingsProvider value={record}>
            <TopBar
              parts={parts}
              alertsOpen={false}
              galleryOpen={false}
              toggleAlerts={() => undefined}
              bell={createRef()}
              tabs={<nav data-testid="part-tabs" />}
              gallery={null}
              layer={layer}
              keyMarket="BTC-PERP"
              mode="phone"
              late={false}
              wings={null}
            />
          </DeskSettingsProvider>
        </div>
      </TestSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const byTestId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const deskMenu = () => byTestId('perps-bar-more');
const folded = () => document.getElementById(deskMenu().getAttribute('aria-controls')!)!;

describe('the phone desk’s menu after Settings', () => {
  it('folds away when Settings opens, and stays folded once Settings closes, focus back on the Desk menu', () => {
    act(() => deskMenu().click());
    expect(deskMenu().getAttribute('aria-expanded')).toBe('true');
    expect(folded().hidden).toBe(false);

    act(() => byTestId('perps-settings-key').click());
    act(() => byTestId('perps-menu-settings').click());
    expect(host.querySelector('[role="dialog"], dialog')).not.toBeNull();
    expect(deskMenu().getAttribute('aria-expanded')).toBe('false');
    expect(folded().hidden).toBe(true);

    act(() => host.querySelector<HTMLButtonElement>('[aria-label^="Close"]')!.click());
    expect(host.querySelector('dialog[open], [role="dialog"]')).toBeNull();
    expect(deskMenu().getAttribute('aria-expanded')).toBe('false');
    expect(folded().hidden).toBe(true);
    expect(document.activeElement).toBe(deskMenu());
  });
});
