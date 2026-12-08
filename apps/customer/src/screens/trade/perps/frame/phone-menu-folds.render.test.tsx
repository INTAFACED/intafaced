// @vitest-environment happy-dom
// Issue 14399 (S04): on a phone the desk's bar folds into its Desk menu. Choosing Settings there opens the settings
// window over the desk and folds the menu away, so once the window closes the part tabs are whole again and focus is back
// on the Desk menu's key, never on a key hidden in the folded menu.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskParts } from '../../futures/VenueFuturesDesk';
import { DeskSettingsProvider, type DeskSettingsRecord } from '../desk-settings';
import { TopBar } from './TopBar';
import { preloadSettingsDialogs } from '../DeskSettings';

// The settings dialogs load on their first opening; these tests read them opened, as a browser shows them once they arrived.
await preloadSettingsDialogs();

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../../../features/session/session', () => ({ useSession: () => ({ api: {}, userId: 'u-1' }) }));
vi.mock('../DeskNews', () => ({ DeskNews: () => null }));
vi.mock('../desk-news', () => ({ useNewsUnseen: () => false }));

let host: HTMLDivElement;
let root: Root;
const layer = createRef<HTMLDivElement>();
const record: DeskSettingsRecord = { record: { status: 'ready', value: {} }, change: async () => ({ ok: true }) };
const parts: Pick<DeskParts, 'status' | 'owner'> = {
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
  // A phone: 390 wide, narrower than the desk's wide bar.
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
          />
        </DeskSettingsProvider>
      </div>,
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
