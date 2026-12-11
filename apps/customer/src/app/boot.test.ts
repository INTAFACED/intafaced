// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT, VIEW_KEY } from './boot';
import { savePreferences } from '../shared/preferences';

const html = document.documentElement;

function boot(path: string, view?: object) {
  history.replaceState(null, '', path);
  localStorage.clear();
  if (view) localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  html.removeAttribute('data-boot');
  document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
  new Function(BOOT_SCRIPT)();
  return document.getElementById('root')!;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  html.removeAttribute('data-boot');
  localStorage.clear();
});

describe('the boot script', () => {





  it('takes the frame out of the page once it is done, and at once where it never shows (#13567)', async () => {
    const frame = () => document.getElementById('boot-frame');
    for (const path of ['/trade', '/money']) {
      boot(path);
      expect(frame(), path).toBeNull();
    }
    boot('/home', { layoutMode: 'pro' });
    expect(frame()).toBeNull();
    const root = boot('/home');
    expect(frame()).not.toBeNull();
    root.innerHTML = '<div data-testid="if-home"></div>';
    await flush();
    expect(frame()).toBeNull();
    boot('/home');
    window.dispatchEvent(new Event('error'));
    expect(frame()).toBeNull();
  });


  it('reads the key the app keeps its layout preference under: a Pro choice the app saved leaves Home unmarked', () => {
    history.replaceState(null, '', '/home');
    localStorage.clear();
    savePreferences({ layoutMode: 'pro' });
    expect(JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}')).toMatchObject({ layoutMode: 'pro' });
    html.removeAttribute('data-boot');
    new Function(BOOT_SCRIPT)();
    expect(html.hasAttribute('data-boot')).toBe(false);
    savePreferences({ layoutMode: 'simple' });
    new Function(BOOT_SCRIPT)();
    expect(html.getAttribute('data-boot')).toBe('home');
  });

  it('sets no look: Volt is on the root from index.html, whatever the query says', () => {
    for (const path of ['/home', '/trade', '/home?look=off', '/home?look=off&direction=x']) {
      boot(path);
      expect(html.hasAttribute('data-look'), path).toBe(false);
      expect(html.hasAttribute('data-direction'), path).toBe(false);
    }
  });
});


