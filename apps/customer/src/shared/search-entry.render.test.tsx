// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEventListener } from './outside';
import { openSearch, useSearchBox, useSearchField, type SearchPress } from './search-entry';

let host: HTMLDivElement;
let root: Root;
const boundKey = vi.fn();

function Page({ field }: { field: readonly SearchPress[] }) {
  useEventListener<KeyboardEvent>(window, 'keydown', (event) => {
    if (!event.defaultPrevented) boundKey();
  });
  useSearchField((by) => (field.includes(by) ? document.getElementById('filter') : null));
  return <input id="filter" />;
}

function Box({ name }: { name: string }) {
  const [text, setText] = useState<string | null>(null);
  useSearchBox({
    shown: text !== null,
    open: (startText = 'as it was left') => setText(startText),
    close: () => setText(null),
    slashText: () => '/',
  });
  return <output id={name}>{text}</output>;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  boundKey.mockReset();
  vi.unstubAllGlobals();
});

const draw = (node: React.ReactNode) => act(() => root.render(node));
const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void document.body.dispatchEvent(event));
  return event.defaultPrevented;
};
const opens = (startText: string) => {
  let opened = false;
  act(() => void (opened = openSearch(startText)));
  return opened;
};
const says = (name: string) => document.getElementById(name)?.textContent;

describe('the one way to open search', () => {
  // Catches: the desk's capture listener stealing the command shortcut before the window sees it. A test with only a chart or only a window cannot see the conflict.
  it.each([{ metaKey: true }, { ctrlKey: true }])('shares K with the command button and keeps / local for %o', (modifier) => {
    const local = <Page field={['slash', 'chord']} />;
    draw(
      <>
        {local}
        <Box name="commands" />
      </>,
    );
    const chord = { key: 'k', ...modifier };
    expect(press(chord)).toBe(true);
    expect(says('commands')).toBe('as it was left');
    expect(document.activeElement?.id).not.toBe('filter');
    expect(press({ ...chord, repeat: true })).toBe(true);
    expect(says('commands')).toBe('as it was left');
    expect(press(chord)).toBe(true);
    expect(says('commands')).toBe('');
    expect(press({ key: '/' })).toBe(true);
    expect(document.activeElement?.id).toBe('filter');
    expect(says('commands')).toBe('');
    expect(boundKey).not.toHaveBeenCalled();

    const dialog = document.createElement('dialog');
    host.append(dialog);
    dialog.showModal();
    document.getElementById('filter')!.blur();
    expect(press(chord)).toBe(false);
    expect(document.activeElement?.id).not.toBe('filter');
    expect(says('commands')).toBe('');
    dialog.close();

    draw(local);
    document.getElementById('filter')!.blur();
    expect(press(chord)).toBe(true);
    expect(document.activeElement?.id).toBe('filter');
  });

  // Catches: OS key repeat closing and reopening the command window while K is still down. A single keydown always opens correctly.
  it('keeps a held shortcut from dismissing the window it just opened', () => {
    draw(<Box name="commands" />);
    const chord = { key: 'k', metaKey: true };
    expect(press(chord)).toBe(true);
    expect(press({ ...chord, repeat: true })).toBe(true);
    expect(says('commands')).toBe('as it was left');
    expect(press(chord)).toBe(true);
    expect(says('commands')).toBe('');
  });

  // Catches: "/" reaching a trading key before the page's search. On a German keyboard "/" is Shift+7, which a trader can bind to a market order, so a search would send one.
  it("a page's own field takes the key before any other key on the page sees it, and the box takes only what the page leaves", () => {
    draw(
      <>
        <Box name="box" />
        <Page field={['slash']} />
      </>,
    );
    expect(press({ key: '/', code: 'Digit7', shiftKey: true })).toBe(true);
    expect(document.activeElement?.id).toBe('filter');
    expect(boundKey).not.toHaveBeenCalled();
    expect(says('box')).toBe('');
    expect(press({ key: 'k', metaKey: true })).toBe(true);
    expect(says('box')).toBe('as it was left');
    expect(press({ key: 'K', ctrlKey: true })).toBe(true);
    expect(says('box')).toBe('');
  });

  // Catches: the box opening out of reach behind a native dialog, or an old product's box answering after the window crossed to the other app.
  it('opens the box on screen with the words it is given, and nothing behind an open dialog', () => {
    draw(<Box key="desktop" name="desktop" />);
    draw(<Box key="phone" name="phone" />);
    const dialog = document.createElement('dialog');
    host.append(dialog);
    dialog.showModal();
    expect(opens('eth')).toBe(false);
    expect(press({ key: 'k', ctrlKey: true })).toBe(false);
    dialog.close();
    expect(opens('eth')).toBe(true);
    expect(says('phone')).toBe('eth');
    draw(null);
    expect(opens('eth')).toBe(false);
    expect(press({ key: 'k', ctrlKey: true })).toBe(false);
  });
});
