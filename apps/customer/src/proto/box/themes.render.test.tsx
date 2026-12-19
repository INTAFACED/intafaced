// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeStudio, openStudio } from './studio';
import { BUILT_IN, DARK_QUERY, getLook, hslFrom, jsonOf, linkOf, parseTheme, readLook, setLook } from './theme';
import { closeBox, getUi, openBox, openMenu, setUi } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the theme editor', () => {
  let host: HTMLDivElement;
  let root: Root;
  let systemDark = true;
  const asking = new Set<() => void>();
  const copied: string[] = [];
  beforeEach(() => {
    systemDark = true;
    copied.length = 0;
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query === DARK_QUERY && systemDark;
      },
      addEventListener: (_: string, f: () => void) => void asking.add(f),
      removeEventListener: (_: string, f: () => void) => void asking.delete(f),
    }));
    const clipboard = { writeText: async (text: string) => void copied.push(text) };
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: clipboard } }));
    const w = getWorld();
    w.ready = true;
    w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' }];
    setMine({ recent: [], words: [] });
    setLook(readLook(null));
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => closeStudio());
    act(() => setUi({ menu: null }));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const studio = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Themes"]');
  const button = (name: string) =>
    [...studio()!.querySelectorAll<HTMLElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
  const field = (name: string) => studio()!.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  const press = (key: string) =>
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')!.set!.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const click = async (name: string) => act(async () => button(name).click());
  const painted = (name: string) => document.documentElement.style.getPropertyValue(name);
  const preview = () => studio()!.querySelector<HTMLElement>('[role="img"][aria-label^="How "]')!;

  // Catches: the editor unreachable from the box, or both open at once with their keys mixed
  it("opens from the box's action menu and closes the box; Esc closes it", () => {
    act(() => openBox());
    act(() => openMenu({ kind: 'coin', coin: 'BTC' }));
    const menu = document.querySelector<HTMLInputElement>('.bx-act input')!;
    type(menu, 'colours');
    act(() => void menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(studio()).not.toBeNull();
    expect(getUi().open).toBe(false);
    press('b');
    press('/');
    expect(getUi().open).toBe(false);
    press('Escape');
    expect(studio()).toBeNull();
  });

  // Catches: a built-in theme changed in place, or a copy that cannot be changed
  it('locks a built-in theme until it is duplicated; the copy is renamed and edited with a live preview', async () => {
    act(() => openStudio());
    expect(field('Red').readOnly).toBe(true);
    expect(button('Pick Red')).toBeUndefined();
    await click('Duplicate');
    type(field('Name'), 'Night');
    type(field('Red'), '#123456');
    type(field('Green'), '00ff00');
    type(field('Price up'), '#abcdef');
    expect(getLook().themes).toEqual([]);
    expect(preview().style.getPropertyValue('--bx-red')).toBe('#123456');
    expect(studio()!.textContent).toContain('Unsaved');
    expect(button('Use as the dark theme')).toBeUndefined();
    await click('Save');
    expect(studio()!.textContent).not.toContain('Unsaved');
    const [own] = getLook().themes;
    expect(own).toMatchObject({ name: 'Night', color: { red: '#123456', green: '#00ff00' }, semantic: { up: '#abcdef' } });
    expect(preview().style.getPropertyValue('--bx-red')).toBe('#123456');
    expect(preview().style.getPropertyValue('--bx-red-text')).not.toBe('#123456');
    expect(BUILT_IN[0]!.color.red).toBe('#ff6363');
    expect(painted('--bx-red')).toBe('#ff6363');
    await click('Use as the dark theme');
    expect(painted('--bx-red')).toBe('#123456');
    expect(readLook(localStorage.getItem('intafaced.trial.theme.v1'))).toEqual(getLook());
  });

  // Catches: half a colour or an empty name saved while it is being typed
  it('saves neither half a colour nor an empty name', async () => {
    act(() => openStudio());
    await click('Duplicate');
    const before = getLook().drafts[0]!.now;
    type(field('Red'), '#12');
    type(field('Name'), ' ');
    expect(field('Red').value).toBe('#12');
    expect(getLook().drafts[0]!.now).toEqual(before);
  });

  // Catches: an unsaved change reaching the app, lost on closing, or left behind by Revert changes
  it('keeps a change unsaved until Save, also after closing, and Revert changes takes it back', async () => {
    act(() => openStudio());
    await click('Duplicate');
    await click('Save');
    await click('Use as the dark theme');
    type(field('Red'), '#123456');
    expect(painted('--bx-red')).toBe('#ff6363');
    act(() => field('Red').focus());
    press('Escape');
    expect(studio()).toBeNull();
    expect(readLook(localStorage.getItem('intafaced.trial.theme.v1'))).toEqual(getLook());
    act(() => openStudio());
    expect(field('Red').value).toBe('#123456');
    await click('Revert changes');
    expect(field('Red').value).toBe('#ff6363');
    type(field('Red'), '#654321');
    await click('Save');
    expect(painted('--bx-red')).toBe('#654321');
  });

  // Catches: Esc doing nothing after a button that goes away when it is pressed
  it.each(['Save', 'Revert changes'])('Esc still closes the editor after %s', async (name) => {
    act(() => openStudio());
    await click('Duplicate');
    type(field('Red'), '#123456');
    act(() => button(name).focus());
    await click(name);
    await act(async () => void (await new Promise(requestAnimationFrame)));
    expect(studio()!.contains(document.activeElement)).toBe(true);
    press('Escape');
    expect(studio()).toBeNull();
  });

  // Catches: a dark theme turned light still used as the dark one
  it('a theme in use that is saved as light gives the dark place back to the built-in one', async () => {
    act(() => openStudio());
    await click('Duplicate');
    await click('Save');
    await click('Use as the dark theme');
    await click('Appearance');
    press('ArrowDown');
    press('Enter');
    expect(getLook().dark).not.toBe('dark');
    await click('Save');
    expect(getLook()).toMatchObject({ dark: 'dark', light: 'light', themes: [{ appearance: 'light' }] });
  });

  // Catches: one colour leaving an old second colour behind, or the second colour lost on the way back
  it('offers one background colour or a gradient of two', async () => {
    const pick = async (key: string) => {
      await click('Background type');
      press(key);
      press('Enter');
    };
    const colors = () => getLook().drafts[0]!.now.color;
    act(() => openStudio());
    await click('Duplicate');
    type(field('Background'), '#101010');
    expect(colors()).toMatchObject({ background: '#101010', backgroundSecondary: '#101010' });
    await pick('ArrowDown');
    expect(field('End colour').value).toBe('#101010');
    type(field('End colour'), '#202020');
    expect(colors()).toMatchObject({ background: '#101010', backgroundSecondary: '#202020' });
    expect(preview().style.getPropertyValue('--bx-glass')).toContain('linear-gradient');
    await pick('ArrowUp');
    expect(colors().backgroundSecondary).toBe('#101010');
    await pick('ArrowDown');
    expect(colors().backgroundSecondary).toBe('#202020');
  });

  // Catches: a colour slider leaving its colour's hues while held, or Esc closing the whole editor from it
  it('the colour panel stays near its colour until it is let go', async () => {
    act(() => openStudio());
    await click('Duplicate');
    await click('Pick Red');
    const hue = () => studio()!.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect([hue().min, hue().max]).toEqual(['-25', '25']);
    type(hue(), '-10');
    expect(Math.round(hslFrom(getLook().drafts[0]!.now.color.red).h)).toBe(350);
    await click('Stay near red');
    expect([hue().min, hue().max]).toEqual(['0', '360']);
    type(hue(), '200');
    await click('Stay near red');
    expect(hue().value).toBe('25');
    act(() => hue().focus());
    press('Escape');
    expect(studio()!.querySelector('input[type="range"]')).toBeNull();
    await click('Pick Text');
    expect([hue().min, hue().max]).toEqual(['0', '360']);
    type(hue(), '120');
    expect(getLook().drafts[0]!.now.color.text).toBe('#40bf40');
  });

  // Catches: a shared theme arriving changed, or a broken one added
  it.each([
    ['Copy link', linkOf],
    ['Copy JSON', jsonOf],
  ] as const)('%s, then adding it, gives the same theme', async (how, text) => {
    act(() => openStudio());
    await click('Duplicate');
    type(field('Blue'), '#0011ff');
    await click('Save');
    const [own] = getLook().themes;
    await click(how);
    expect(copied).toEqual([text(own!, location.origin)]);
    await click('Add a shared theme');
    const area = studio()!.querySelector('textarea')!;
    type(area, 'nonsense');
    await click('Add this theme');
    expect(getLook().themes).toHaveLength(1);
    expect(studio()!.querySelector('[role="alert"]')?.textContent).toMatch(/not one of our themes/);
    type(area, copied[0]!);
    await click('Add this theme');
    const added = getLook().themes[1]!;
    expect({ ...added, id: '', name: '' }).toEqual({ ...own, id: '', name: '' });
    expect(parseTheme(copied[0]!)!.name).toBe(own!.name);
  });

  // Catches: a shared link added without asking, or ignored because the editor is already open
  it('a shared link shows its theme and adds it only when asked, also with the editor open', async () => {
    act(() => openStudio());
    act(() => openStudio(linkOf({ ...BUILT_IN[1]!, name: 'From a friend' }, location.origin)));
    expect(preview().getAttribute('aria-label')).toBe('How From a friend looks');
    expect(getLook().themes).toEqual([]);
    await click('Add this theme');
    expect(getLook().themes.map((t) => t.name)).toEqual(['From a friend']);
    expect(getLook().light).toBe('light');
  });

  // Catches: a deleted theme still in use, or deleted without a question
  it('asks before deleting, and a deleted theme in use gives way to the built-in one', async () => {
    act(() => openStudio());
    await click('Duplicate');
    type(field('Red'), '#123456');
    await click('Save');
    await click('Use as the dark theme');
    await click('Delete');
    press('Escape');
    expect(getLook().themes).toHaveLength(1);
    await click('Delete');
    act(() => [...studio()!.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].at(-1)!.click());
    expect(getLook()).toMatchObject({ themes: [], dark: 'dark' });
    expect(painted('--bx-red')).toBe('#ff6363');
  });

  // Catches: the box staying dark after the system turns light, or following it after being told not to
  it('follows the system appearance, until told to keep one', async () => {
    act(() => openStudio());
    const turn = (dark: boolean) =>
      act(() => {
        systemDark = dark;
        setLook({});
        for (const f of asking) f();
      });
    expect(painted('--bx-scheme')).toBe('dark');
    turn(false);
    expect(painted('--bx-scheme')).toBe('light');
    expect(painted('--bx-text')).toBe('#000000');
    await click('What you see');
    act(() => studio()!.querySelector<HTMLElement>('[role="switch"]')!.click());
    turn(true);
    expect(getLook().appearance).toBe('light');
    expect(painted('--bx-scheme')).toBe('light');
  });

  // Catches: the prices switch changing the danger colour, or not changing the prices
  it('the prices switch swaps up and down and leaves red alone', async () => {
    act(() => openStudio());
    const [up, down, red] = ['--bx-up', '--bx-down', '--bx-red-text'].map(painted);
    await click('What you see');
    await click('Prices');
    press('ArrowDown');
    press('Enter');
    expect(getLook().scheme).toBe('red-up');
    expect(['--bx-up', '--bx-down', '--bx-red-text'].map(painted)).toEqual([down, up, red]);
  });
});
