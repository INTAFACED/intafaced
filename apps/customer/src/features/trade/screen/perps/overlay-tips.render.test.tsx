// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../../shared/preferences';
import { DeskSettingsProvider, type DeskSettingsValue } from './desk-settings';
import { DeskTips, tipPlace } from './overlay-tips';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});
const ROOM = { width: 1440, height: 900 };
const TIP = { width: 200, height: 30 };

describe('where a tip stands', () => {
  // Catches: a tip over the button it explains at the foot of the window, or cut off at its edge, so the reason a key is dead can't be read.
  it('goes over a control at the window’s foot, and stays inside the window beside either edge', () => {
    const foot = tipPlace(box(600, 866, 40, 28), TIP, ROOM, null);
    expect(foot.y + TIP.height).toBeLessThanOrEqual(866);
    expect(tipPlace(box(1410, 10, 28, 28), TIP, ROOM, null).x + TIP.width).toBeLessThanOrEqual(ROOM.width);
    expect(tipPlace(box(0, 10, 28, 28), TIP, ROOM, null).x).toBeGreaterThanOrEqual(0);
  });
});

describe('the desk’s tips', () => {
  let host: HTMLDivElement;
  let root: Root;
  const held: DeskSettingsValue = { keys: { bound: { flatten: { code: 'KeyX', shift: false, alt: false } } } };

  const draw = (controls: React.ReactNode) =>
    act(() =>
      root.render(
        <DeskSettingsProvider value={{ record: { status: 'ready', value: held }, change: async () => ({ ok: true }) }}>
          <div className="pd">
            {controls}
            <DeskTips />
          </div>
        </DeskSettingsProvider>,
      ),
    );
  const at = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;
  const tip = () => host.querySelector<HTMLElement>('[data-testid="desk-tip"]');
  const over = (el: Element, pointerType = 'mouse') =>
    act(() => void el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType, clientX: 5, clientY: 5 })));
  const rest = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    savePreferences({ deskKeys: true });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  // Catches: a tip that names the key the desk came with after a trader has changed it, so the key they press does something else.
  it('says a control’s own words with the key a person set for it, and takes the browser’s own tooltip away meanwhile', () => {
    draw(
      <button id="a" title="Close everything" data-desk-key="flatten">
        Flatten
      </button>,
    );
    over(at('a'));
    expect(tip(), 'not while passing by').toBeNull();
    expect(at('a').getAttribute('title')).toBe('');
    rest(500);
    expect(tip()!.querySelector('.lo-tip-words')!.textContent).toBe('Close everything');
    expect([...tip()!.querySelectorAll('kbd')].map((one) => one.textContent)).toEqual(['X']);
    over(document.body);
    expect(tip()).toBeNull();
    expect(at('a').getAttribute('title')).toBe('Close everything');
  });

  // Catches: a tip that offers a trading key while the keys are turned off.
  it('with the desk keys off, shows no key; a control with only a key then has nothing to say', () => {
    savePreferences({ deskKeys: false });
    draw(
      <>
        <button id="a" title="Close everything" data-desk-key="flatten">
          Flatten
        </button>
        <button id="b" data-desk-key="buyMarket">
          Buy
        </button>
      </>,
    );
    over(at('a'));
    rest(500);
    expect(tip()!.querySelectorAll('kbd')).toHaveLength(0);
    over(at('b'));
    rest(500);
    expect(tip()).toBeNull();
  });

  // Catches: a tip that offers Alt 1 for a layout while the desk's keys are turned off; a tab's fixed key comes from other code than a trading key.
  it('a tab shows its fixed key beside its whole name, and nothing while the desk keys are off', () => {
    const tab = (
      <button id="a" title="Scalping" data-tip-keys="Alt 1">
        Scalping
      </button>
    );
    draw(tab);
    over(at('a'));
    rest(500);
    expect([...tip()!.querySelectorAll('kbd')].map((one) => one.textContent)).toEqual(['Alt', '1']);
    over(document.body);
    act(() => savePreferences({ deskKeys: false }));
    over(at('a'));
    rest(500);
    expect(tip()).toBeNull();
  });

  // Catches: a button with only a picture losing its name for a screen reader while its tip is open, because the browser's own title is taken away.
  it('a control named only by its title keeps that name while the pointer is on it', () => {
    draw(<button id="a" title="Hide the account’s figures" />);
    over(at('a'));
    expect(at('a').getAttribute('aria-label')).toBe('Hide the account’s figures');
    over(document.body);
    expect(at('a').hasAttribute('aria-label')).toBe(false);
  });

  // Catches: "No position to flatten" still shown, or shown again, once there is a position to flatten.
  it('a reason that is withdrawn while the pointer rests on it is gone, not shown again', async () => {
    const flatten = (why?: string) => (
      <button id="a" title={why}>
        Flatten
      </button>
    );
    draw(flatten('No position to flatten'));
    over(at('a'));
    rest(500);
    expect(tip()).not.toBeNull();
    draw(flatten());
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(tip()).toBeNull();
    over(document.body);
    expect(at('a').hasAttribute('title')).toBe(false);
  });

  // Catches: a tip over an open menu's first items, or one stuck on a touch screen where nothing ever leaves the control.
  it('stays away from an open menu’s key, from touch, and from words already whole on screen', () => {
    draw(
      <>
        <button id="a" title="Alerts" aria-expanded="true" />
        <span id="b" title="Bitcoin">
          Bitcoin
        </span>
        <button id="c" title="Alerts" />
      </>,
    );
    for (const id of ['a', 'b']) {
      over(at(id));
      rest(600);
      expect(tip(), id).toBeNull();
    }
    over(at('c'), 'touch');
    rest(600);
    expect(tip()).toBeNull();
  });

  // Catches: a tip that stays over the desk after a press, on top of the review it opened.
  it('a press or a key takes it away', () => {
    draw(<button id="a" title="Alerts" />);
    for (const gone of [new Event('pointerdown', { bubbles: true }), new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })]) {
      over(document.body);
      over(at('a'));
      rest(600);
      expect(tip()).not.toBeNull();
      act(() => void at('a').dispatchEvent(gone));
      expect(tip()).toBeNull();
    }
  });
});
