// @vitest-environment happy-dom
/**
 * The kit parts' keyboard and caret behaviour, drawn in a document: what server markup can't show.
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DecimalInput, Dialog, Sheet, Tabs, isRightToLeft, nextTabIndex, readingArrow } from './b2-basics.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function draw(el: React.ReactElement): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const ITEMS = [
  { label: 'Book', value: 'book' },
  { label: 'Trades', value: 'trades' },
  { label: 'Info', value: 'info' },
];

function TabRow({ dir }: { dir?: 'rtl' | 'ltr' }) {
  const [value, setValue] = React.useState('trades');
  return (
    <div dir={dir}>
      <Tabs id="t" label="Panels" items={ITEMS} value={value} onChange={setValue} />
    </div>
  );
}

const press = (el: Element, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
const shown = (page: HTMLElement) => page.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

describe('Tabs on a right-to-left page', () => {
  it('ArrowLeft moves to the next tab and ArrowRight to the one before, mirrored as the row reads', () => {
    const page = draw(<TabRow dir="rtl" />);
    press(page.querySelector('[aria-selected="true"]')!, 'ArrowLeft');
    expect(shown(page)).toBe('Info');
    expect(document.activeElement?.textContent).toBe('Info');
    press(page.querySelector('[aria-selected="true"]')!, 'ArrowRight');
    press(page.querySelector('[aria-selected="true"]')!, 'ArrowRight');
    expect(shown(page)).toBe('Book');
  });

  it('keeps ArrowRight as next on a left-to-right page, and Home, End, up and down as they were', () => {
    const page = draw(<TabRow />);
    press(page.querySelector('[aria-selected="true"]')!, 'ArrowRight');
    expect(shown(page)).toBe('Info');
    press(page.querySelector('[aria-selected="true"]')!, 'Home');
    expect(shown(page)).toBe('Book');
    expect(nextTabIndex(0, readingArrow('ArrowDown', true), 3)).toBe(1);
    expect(nextTabIndex(0, readingArrow('End', true), 3)).toBe(2);
    expect(readingArrow('ArrowLeft', false)).toBe('ArrowLeft');
  });

  it('reads the nearest dir: a left-to-right island inside a right-to-left page is left to right', () => {
    const page = draw(
      <div dir="rtl">
        <span dir="ltr">
          <b id="in-ltr" />
        </span>
        <b id="in-rtl" />
      </div>,
    );
    expect(isRightToLeft(page.querySelector('#in-ltr')!)).toBe(false);
    expect(isRightToLeft(page.querySelector('#in-rtl')!)).toBe(true);
  });
});

function Amount({ initial = '12.5', precision = 2, label }: { initial?: string; precision?: number; label?: string }) {
  const [value, setValue] = React.useState(initial);
  return (
    <>
      <DecimalInput aria-label="Amount" label={label} value={value} onValueChange={setValue} precision={precision} />
      <output>{value}</output>
    </>
  );
}

/** Types `text` at the caret as a browser does: the box's text changes, the caret sits after it, an input event fires. */
async function typeAt(box: HTMLInputElement, at: number, text: string) {
  box.focus();
  const raw = box.value.slice(0, at) + text + box.value.slice(at);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(box, raw);
    box.setSelectionRange(at + text.length, at + text.length);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('DecimalInput when it does not take what is typed', () => {
  it('keeps the text as typed, the caret after it, and holds no value', async () => {
    const page = draw(<Amount />);
    const box = page.querySelector('input')!;
    await typeAt(box, 1, 'a');
    expect(box.value).toBe('1a2.5');
    expect(box.selectionStart).toBe(2);
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(page.querySelector('output')!.textContent).toBe('');
  });

  it("a bare box announces why it refused the text, in the labelled box's words, linked from the box (#13473)", async () => {
    const labelled = draw(<Amount initial="12.5" label="Amount" />);
    await typeAt(labelled.querySelector('input')!, 1, 'a');
    const words = labelled.querySelector('[role="alert"]')!.textContent;
    expect(words).toBeTruthy();
    act(() => root?.unmount());
    host?.remove();

    const page = draw(<Amount initial="12.5" />);
    const box = page.querySelector('input')!;
    expect(page.querySelector('[role="alert"]')).toBeNull();
    await typeAt(box, 1, 'a');
    expect(box.value).toBe('1a2.5');
    const alert = page.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(words);
    expect(alert?.id).toBeTruthy();
    expect(box.getAttribute('aria-describedby')?.split(' ')).toContain(alert!.id);
    expect(alert?.className).toBe('lt-sr');
  });

  it('a second point is kept as typed too, and taking it out gives the amount back', async () => {
    const page = draw(<Amount initial="1.25" />);
    const box = page.querySelector('input')!;
    await typeAt(box, 2, '.');
    expect(box.value).toBe('1..25');
    expect(page.querySelector('output')!.textContent).toBe('');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '1.25');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(box.value).toBe('1.25');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    expect(page.querySelector('output')!.textContent).toBe('1.25');
  });

  it('a key that adds a decimal past its precision is refused where it was typed: the box and caret stay', async () => {
    const page = draw(<Amount initial="12.55" />);
    const box = page.querySelector('input')!;
    await typeAt(box, 3, '7');
    expect(box.value).toBe('12.55');
    expect(box.selectionStart).toBe(3);
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    expect(page.querySelector('output')!.textContent).toBe('12.55');
  });

  it('a deletion is never refused, even when what is left has more decimals than it takes', async () => {
    const page = draw(<Amount initial="" precision={2} />);
    const box = page.querySelector('input')!;
    await typeKeys(box, '1,000');
    expect(box.value).toBe('1,000');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, ',000');
      box.setSelectionRange(0, 0);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(box.value).toBe(',000');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(page.querySelector('output')!.textContent).toBe('');
  });

  it('a keystroke it takes moves the caret on by one, where it was typed', async () => {
    const page = draw(<Amount />);
    const box = page.querySelector('input')!;
    await typeAt(box, 1, '7');
    expect(box.value).toBe('172.5');
    expect(box.selectionStart).toBe(2);
  });
});

/** Types `text` one key at a time at the end of the box, as a person does. */
async function typeKeys(box: HTMLInputElement, text: string) {
  for (const key of text) await typeAt(box, box.value.length, key);
}

// Each row is typed key by key into an empty field: a comma is the decimal point and stays as typed, a comma that could
// group thousands is refused, a key that adds digits finer than the field's precision is refused, and other text a
// field can't take stays as typed, refused in words, so the digits after a refused key never join on into a larger order.
describe('an order ticket field typed key by key is never a different number', () => {
  const rows: { field: string; precision: number; typed: string; box: string; value: string; says?: string }[] = [
    { field: 'ETH-PERP size', precision: 4, typed: '0,02', box: '0,02', value: '0.02' },
    { field: 'ETH-PERP size', precision: 4, typed: '1,5', box: '1,5', value: '1.5' },
    { field: 'ETH-PERP price', precision: 1, typed: '1500,5', box: '1500,5', value: '1500.5' },
    { field: 'PURR-USDC amount', precision: 0, typed: '2.5', box: '2', value: '2' },
    { field: 'PURR-USDC amount', precision: 0, typed: '10.75', box: '10', value: '10' },
    { field: 'PURR-USDC price', precision: 4, typed: '4,5', box: '4,5', value: '4.5' },
    { field: 'PURR-USDC sell amount', precision: 0, typed: '2.9979', box: '2', value: '2' },
    { field: 'a size', precision: 4, typed: '-3', box: '-3', value: '', says: 'Numbers only' },
    { field: 'a size', precision: 4, typed: '1e2', box: '1e2', value: '', says: 'Numbers only' },
    // J-cex-spot-04 #3: finer digits than the tick or lot cannot be typed; the box keeps the figure on the step.
    { field: 'a size', precision: 2, typed: '1.234', box: '1.23', value: '1.23' },
    { field: 'a spot price on a 0.1 tick', precision: 1, typed: '20.15', box: '20.1', value: '20.1' },
    { field: 'a spot price on a 1e-8 tick', precision: 8, typed: '1.111111115', box: '1.11111111', value: '1.11111111' },
    { field: 'a spot price on a 0.1 tick', precision: 1, typed: '20.157', box: '20.1', value: '20.1' },
    // J-cex-spot-04 #3 on a whole-number lot: a decimal mark is the keystroke finer than the lot, and the digits after it finer still.
    { field: 'a whole-number lot', precision: 0, typed: '1.', box: '1', value: '1' },
    { field: 'a whole-number lot', precision: 0, typed: '1,', box: '1', value: '1' },
    { field: 'a venue size', precision: 18, typed: '1,000', box: '1,000', value: '', says: 'No thousands separators' },
    { field: 'a venue price', precision: 18, typed: '2,500', box: '2,500', value: '', says: 'No thousands separators' },
    { field: 'a venue size', precision: 18, typed: '1,0005', box: '1,0005', value: '1.0005' },
  ];
  for (const row of rows) {
    it(`${row.field}: "${row.typed}" is ${row.value === '' ? 'kept as typed and refused' : row.value}`, async () => {
      const page = draw(<Amount initial="" precision={row.precision} label="Size" />);
      const box = page.querySelector('input')!;
      await typeKeys(box, row.typed);
      expect(box.value).toBe(row.box);
      expect(page.querySelector('output')!.textContent).toBe(row.value);
      if (row.says === undefined) {
        expect(box.hasAttribute('aria-invalid')).toBe(false);
        expect(page.querySelector('[role="alert"]')).toBeNull();
      } else {
        expect(box.getAttribute('aria-invalid')).toBe('true');
        const alert = page.querySelector('[role="alert"]')!;
        expect(alert.textContent).toBe(row.says);
        expect(box.getAttribute('aria-describedby')).toContain(alert.id);
      }
    });
  }

  it('a value set from outside ends the refused text, and a later empty value never brings it back', async () => {
    function WithMax() {
      const [value, setValue] = React.useState('');
      return (
        <>
          <DecimalInput label="Size" value={value} onValueChange={setValue} precision={0} onMax={() => setValue('3')} />
          <button type="button" id="clear" onClick={() => setValue('')} />
        </>
      );
    }
    const page = draw(<WithMax />);
    const box = page.querySelector('input')!;
    await typeKeys(box, '2a');
    expect(box.value).toBe('2a');
    await act(async () => page.querySelector<HTMLButtonElement>('.lt-field-key')!.click());
    expect(box.value).toBe('3');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    await act(async () => page.querySelector<HTMLButtonElement>('#clear')!.click());
    expect(box.value).toBe('');
  });

  it('a whole-number field refuses a decimal mark and its fraction, until a value set from outside or a deletion ends it', async () => {
    function WithMax() {
      const [value, setValue] = React.useState('');
      return (
        <>
          <DecimalInput label="Size" value={value} onValueChange={setValue} precision={0} onMax={() => setValue('3')} />
          <output>{value}</output>
        </>
      );
    }
    const page = draw(<WithMax />);
    const box = page.querySelector('input')!;
    await typeKeys(box, '2.5');
    expect(box.value).toBe('2');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    await act(async () => page.querySelector<HTMLButtonElement>('.lt-field-key')!.click());
    expect(box.value).toBe('3');
    await typeKeys(box, '5');
    expect(box.value).toBe('35');
    expect(page.querySelector('output')!.textContent).toBe('35');
    await typeKeys(box, '.');
    expect(box.value).toBe('35');
    await typeKeys(box, '9');
    expect(box.value).toBe('35');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '3');
      box.setSelectionRange(1, 1);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await typeKeys(box, '7');
    expect(box.value).toBe('37');
    expect(page.querySelector('output')!.textContent).toBe('37');
  });
});

// A box can already show more decimals than its precision takes, once a market's tick or lot changes under it.
// An edit that leaves it no finer than it was is kept and refused in words, never ignored without a word.
describe('a box finer than a new, smaller precision', () => {
  function Ticket({ initial, from, to }: { initial: string; from: number; to: number }) {
    const [value, setValue] = React.useState(initial);
    const [precision, setPrecision] = React.useState(from);
    return (
      <>
        <DecimalInput label="Price" value={value} onValueChange={setValue} precision={precision} />
        <button type="button" id="tick" onClick={() => setPrecision(to)} />
        <output>{value}</output>
      </>
    );
  }
  async function moveTick(page: HTMLElement) {
    await act(async () => page.querySelector<HTMLButtonElement>('#tick')!.click());
  }

  it('a tick moving from 0.01 to 0.1 with "20.15" in the box: a digit typed before the point is kept and says why', async () => {
    const page = draw(<Ticket initial="20.15" from={2} to={1} />);
    const box = page.querySelector('input')!;
    await moveTick(page);
    expect(box.value).toBe('20.15');
    await typeAt(box, 0, '1');
    expect(box.value).toBe('120.15');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    const alert = page.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('Up to 1 decimal place');
    expect(box.getAttribute('aria-describedby')).toContain(alert.id);
    expect(page.querySelector('output')!.textContent).toBe('');
  });

  it('a tick moving from 0.01 to 0.1 with "20.15" in the box: a digit finer still is refused, and trimming to the tick takes it', async () => {
    const page = draw(<Ticket initial="20.15" from={2} to={1} />);
    const box = page.querySelector('input')!;
    await moveTick(page);
    await typeAt(box, 5, '7');
    expect(box.value).toBe('20.15');
    expect(page.querySelector('output')!.textContent).toBe('20.15');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, '20.1');
      box.setSelectionRange(4, 4);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(box.value).toBe('20.1');
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    expect(page.querySelector('output')!.textContent).toBe('20.1');
  });

  it('a lot moving from 0.1 to 1 with "2.5" in the box: a digit typed before the point is kept and says why', async () => {
    const page = draw(<Ticket initial="2.5" from={1} to={0} />);
    const box = page.querySelector('input')!;
    await moveTick(page);
    await typeAt(box, 0, '1');
    expect(box.value).toBe('12.5');
    expect(page.querySelector('[role="alert"]')!.textContent).toBe('Whole numbers only');
    expect(page.querySelector('output')!.textContent).toBe('');
  });
});

describe('Sheet', () => {
  // Escape asks the caller; a caller that declines (a request in flight) keeps the sheet open, so the retry
  // the room shows after a lost reply stays on screen (J-developer-07: "After a lost reply the dialog stays open").
  it('stays open on Escape when the caller declines to close', () => {
    let asked = 0;
    const el = draw(
      <Sheet open title="Rotate this key" onClose={() => asked++}>
        Rotating…
      </Sheet>,
    );
    const dialog = el.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    // The browser's Escape: a cancelable cancel, then a close unless the page prevented it.
    act(() => {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    });
    expect(asked).toBe(1);
    expect(dialog.open).toBe(true);
  });

  it('closes on Escape when the caller agrees', () => {
    function Room() {
      const [open, setOpen] = React.useState(true);
      return (
        <Sheet open={open} title="Rotate this key" onClose={() => setOpen(false)}>
          Ready
        </Sheet>
      );
    }
    const el = draw(<Room />);
    const dialog = el.querySelector('dialog')!;
    act(() => {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    });
    expect(dialog.open).toBe(false);
  });
});

describe('Dialog', () => {
  function Opener({ menu = false }: { menu?: boolean }) {
    const [open, setOpen] = React.useState(false);
    const [item, setItem] = React.useState(menu);
    const key = React.useRef<HTMLButtonElement>(null);
    return (
      <>
        <button type="button" ref={key} data-testid="key">
          Settings
        </button>
        {item ? (
          <button
            type="button"
            data-testid="item"
            onClick={() => {
              setItem(false);
              setOpen(true);
            }}
          >
            Open
          </button>
        ) : menu ? null : (
          <button type="button" data-testid="opener" onClick={() => setOpen(true)}>
            Open
          </button>
        )}
        {open ? (
          <Dialog title="Settings" closeLabel="Close" onClose={() => setOpen(false)} returnTo={menu ? () => key.current : undefined}>
            <p>Body</p>
          </Dialog>
        ) : null}
      </>
    );
  }
  // The press moves focus as a person's does: onto the key pressed.
  const press = (el: HTMLElement) =>
    act(() => {
      el.focus();
      el.click();
    });
  const closeKey = (box: HTMLElement) => box.querySelector<HTMLButtonElement>('dialog button[aria-label="Close"]')!;

  it('gives focus back to the button that opened it once it closes (#12914)', () => {
    const box = draw(<Opener />);
    const opener = box.querySelector<HTMLButtonElement>('[data-testid="opener"]')!;
    opener.focus();
    press(opener);
    expect(box.querySelector('dialog')).not.toBeNull();
    press(closeKey(box));
    expect(box.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('gives focus to returnTo when what opened it has gone from the page, as a closed menu item has', () => {
    const box = draw(<Opener menu />);
    const item = box.querySelector<HTMLButtonElement>('[data-testid="item"]')!;
    item.focus();
    press(item);
    press(closeKey(box));
    expect(document.activeElement).toBe(box.querySelector('[data-testid="key"]'));
  });
});

describe('Dialog that moves (moveHint)', () => {
  // Spread, so this file loads on a kit whose Dialog has no moveHint yet and fails there by its own expects.
  const moving = { moveHint: 'Drag the title to move Settings' };
  const drawMoving = () =>
    draw(
      <Dialog title="Settings" closeLabel="Close" onClose={() => undefined} {...moving}>
        <p>Body</p>
      </Dialog>,
    );
  const press = (el: HTMLElement, ...keys: string[]) =>
    act(() => {
      for (const key of keys) el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  /** The dialog drawn at `box` in a window `width` by `height`, wherever it has been moved to. */
  const placed = (dialog: HTMLElement, box: { left: number; top: number; right: number; bottom: number }) => {
    const shift = () => {
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(dialog.style.transform);
      return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
    };
    dialog.getBoundingClientRect = () => {
      const { x, y } = shift();
      return { left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y } as DOMRect;
    };
  };

  it('heads with a draggable handle named by its title, described by the hint, that the arrow keys move a step', () => {
    const box = drawMoving();
    const dialog = box.querySelector('dialog')!;
    const handle = dialog.querySelector<HTMLElement>('header.lt-sheet-head > [role="button"]');
    expect(handle?.getAttribute('aria-roledescription')).toBe('draggable');
    expect(handle!.textContent).toContain('Settings');
    expect(document.getElementById(handle!.getAttribute('aria-describedby')!)?.textContent).toBe('Drag the title to move Settings');
    expect(dialog.getAttribute('aria-labelledby')).toBe(handle!.querySelector('h2')!.id);
    placed(dialog, { left: 100, top: 150, right: 600, bottom: 500 });
    press(handle!, 'ArrowRight', 'ArrowDown');
    expect(dialog.style.transform).toBe('translate(16px, 16px)');
    press(handle!, 'ArrowLeft', 'ArrowLeft', 'ArrowUp');
    expect(dialog.style.transform).toBe('translate(-16px, 0px)');
  });

  it('stays whole in the window however far it is moved, and one larger than the window keeps its start edge in it', () => {
    Object.assign(window, { innerWidth: 1024, innerHeight: 768 });
    const box = drawMoving();
    const dialog = box.querySelector('dialog')!;
    const handle = dialog.querySelector<HTMLElement>('[aria-roledescription="draggable"]');
    expect(handle).not.toBeNull();
    placed(dialog, { left: 10, top: 20, right: 510, bottom: 750 });
    press(handle!, ...Array<string>(5).fill('ArrowDown'), ...Array<string>(5).fill('ArrowLeft'));
    expect(dialog.style.transform).toBe('translate(-10px, 18px)');
    placed(dialog, { left: 5, top: 5, right: 1500, bottom: 300 });
    // Wider than the window, its start edge 5 past the window's: a step toward the end brings that edge back in, no further.
    press(handle!, 'ArrowRight');
    expect(dialog.style.transform).toBe('translate(-5px, 18px)');
  });

  it('without a hint keeps its plain head', () => {
    const box = draw(
      <Dialog title="Settings" closeLabel="Close" onClose={() => undefined}>
        <p>Body</p>
      </Dialog>,
    );
    expect(box.querySelector('header.lt-sheet-head > h2.lt-sheet-title')).not.toBeNull();
    expect(box.querySelector('[aria-roledescription]')).toBeNull();
  });
});
