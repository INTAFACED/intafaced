// @vitest-environment happy-dom
// The perp desk's Account panel hides its figures with one eye key in its head: the same privacy mode the top
// bar's Settings menu shows, so either one turns it on and both say so.
import { host, render, perps, key, pick, press } from './testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { savePreferences } from '../../../../shared/preferences';

describe('/trade/perps, the account panel’s eye key', () => {
  const eye = () => host.querySelector<HTMLButtonElement>('[data-testid="account-privacy"]')!;
  const panel = () => host.querySelector<HTMLElement>('[data-testid="perps-account"]')!;
  /** The top bar's Settings menu's Privacy mode, read the way a person reads it: open the menu, look, close it. */
  const menuPrivacy = () => {
    press(host.querySelector('[data-testid="perps-settings-key"]'));
    const on = document.querySelector('[data-testid="perps-menu-privacy"]')!.getAttribute('aria-checked');
    key({ key: 'Escape' });
    return on;
  };

  it('one press masks every figure in the Account panel and turns the Settings menu’s Privacy mode on; a second shows them again', () => {
    savePreferences({ hideBalances: false });
    render(perps());
    expect(host.querySelectorAll('[data-testid="account-privacy"]')).toHaveLength(1);
    expect(eye().closest('[data-testid="perps-account"]')).toBe(panel());
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(eye().getAttribute('aria-label')).toBe('Hide the account’s figures');
    expect(eye().querySelector('svg path[d^="m2.4 13.6"]')).toBeNull();
    expect(panel().textContent).toContain('+12.5 USDC');
    expect(menuPrivacy()).toBe('false');

    press(eye());
    expect(panel().textContent).not.toContain('12.5');
    expect(panel().textContent).toContain(`${HIDDEN_MASK} USDC`);
    expect(eye().getAttribute('aria-pressed')).toBe('true');
    expect(eye().getAttribute('aria-label')).toBe('Show the account’s figures');
    expect(eye().querySelector('svg path[d^="m2.4 13.6"]')).not.toBeNull();
    expect(menuPrivacy()).toBe('true');

    press(eye());
    expect(panel().textContent).toContain('+12.5 USDC');
    expect(panel().textContent).not.toContain(HIDDEN_MASK);
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(menuPrivacy()).toBe('false');
  });

  it('follows Privacy mode when it is changed from the Settings menu', () => {
    savePreferences({ hideBalances: false });
    render(perps());
    expect(host.querySelectorAll('[data-testid="account-privacy"]')).toHaveLength(1);
    pick(host.querySelector('[data-testid="perps-settings-key"]'), 'perps-menu-privacy');
    expect(eye().getAttribute('aria-pressed')).toBe('true');
    expect(eye().getAttribute('aria-label')).toBe('Show the account’s figures');
    expect(panel().textContent).not.toContain('12.5');
    key({ key: 'Escape' });
    pick(host.querySelector('[data-testid="perps-settings-key"]'), 'perps-menu-privacy');
    expect(eye().getAttribute('aria-pressed')).toBe('false');
    expect(eye().getAttribute('aria-label')).toBe('Hide the account’s figures');
    expect(panel().textContent).toContain('+12.5 USDC');
  });
});
