// @vitest-environment happy-dom
// `/trade/positions` is now the desk's Positions panel: the address opens the desk, and the panel's All venues
// tab holds everything the page did (every venue's positions with totals, close all, the modes and the sub-accounts).
import { host, root, render, perps, pick, press, setRoot } from './testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { findRoom } from '../../../../app/navigation';
import PerpsScreen from './';

describe('/trade/positions, now the Positions panel’s All venues tab (#13039)', () => {
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
  const blotter = () => host.querySelector('[data-testid="perps-blotter"] [data-testid="venue-blotter"]');
  const tab = (name: string) => [...(blotter()?.querySelectorAll('button, [role="radio"]') ?? [])].find((b) => b.textContent === name);
  const venuesKey = () => host.querySelector('[data-testid="perps-blotter"] header [data-testid="perps-blotter-venues"]');
  const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
  const unmount = () => {
    const mounted = root;
    setRoot(null);
    act(() => mounted?.unmount());
  };
  afterEach(() => history.replaceState(null, '', '/'));

  it('/trade/positions opens the desk itself, on the Positions panel’s All venues tab, keeping its address and sub-account', () => {
    const room = findRoom('/trade/positions')!;
    expect(room.alias).toBeUndefined();
    expect(room.screen).toBe('trade/futures');
    history.replaceState(null, '', '/trade/positions?subAccount=0xabc');
    render(atAddress());
    expect(blotter()!.querySelector('[data-testid="positions-all"]')).not.toBeNull();
    expect(venuesKey()?.getAttribute('aria-pressed')).toBe('true');
    expect(location.pathname).toBe('/trade/positions');
  });

  it('the Positions panel gains an All venues tab: every venue’s positions with their totals, close all, the modes and the sub-accounts', () => {
    render(perps());
    expect(host.querySelector('[data-testid="positions-all"]')).toBeNull();
    // The key sits in the panel's head row, so the tabs keep one line and the table starts where it did.
    expect(venuesKey()?.getAttribute('aria-pressed')).toBe('false');
    expect(tab('All venues')).toBeUndefined();
    press(venuesKey());
    expect(venuesKey()?.getAttribute('aria-pressed')).toBe('true');
    expect(blotter()!.querySelector('[aria-pressed="true"]')?.textContent).toBe('All venues');
    const venues = blotter()!.querySelector('[data-testid="positions-venues"]');
    expect(venues).not.toBeNull();
    expect(venues!.querySelector('[data-testid="positions-all"] h2')?.textContent).toContain('All positions');
    expect(venues!.querySelector('[data-testid="positions-close-all"]')?.textContent).toContain('Close all positions');
    expect(venues!.querySelector('[data-testid="positions-modes"]')).not.toBeNull();
    expect(venues!.querySelector('[data-testid="positions-subs"]')).not.toBeNull();
    expect(venues!.querySelector('[data-testid="account-metrics"]')).not.toBeNull();
    expect(venues!.textContent).toContain('INTAFACED holds none of it');
    // Back on Positions, the desk's own table of this venue's positions.
    press(tab('Positions'));
    expect(blotter()!.querySelector('[data-testid="positions-venues"]')).toBeNull();
    press(venuesKey());
    press(venuesKey());
    expect(blotter()!.querySelector('[data-testid="positions-venues"]')).toBeNull();
  });

  it('?open=positions opens the panel on All venues, and ?tab=margin-calls on its Margin calls tab', () => {
    history.replaceState(null, '', '/trade/futures?open=positions');
    render(atAddress());
    expect(blotter()!.querySelector('[data-testid="positions-all"]')).not.toBeNull();
    unmount();
    history.replaceState(null, '', '/trade/futures?tab=margin-calls&open=positions');
    render(atAddress());
    expect(blotter()!.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Margin calls');
    expect(blotter()!.querySelector('[data-testid="positions-all"]')).toBeNull();
  });

  it('a kept layout with no Positions panel draws one when the address asks for it, as Add panel would', () => {
    render(perps());
    pick(host.querySelector('[data-testid="perps-blotter"] button[aria-label="Panel menu"]'), 'perps-blotter-remove');
    expect(panels()).not.toContain('perps-blotter');
    unmount();
    history.replaceState(null, '', '/trade/futures?open=positions');
    render(atAddress());
    expect(panels()).toContain('perps-blotter');
    expect(blotter()!.querySelector('[data-testid="positions-all"]')).not.toBeNull();
  });
});
