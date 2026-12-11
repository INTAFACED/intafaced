// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ToastProvider, useToast } from './toast.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let mount: HTMLElement | null = null;
let api: ReturnType<typeof useToast> | null = null;

// External: happy-dom opens a dialog by showModal() but matches none as `:modal`, as a browser does; the test marks them.
const shownModal = new WeakSet<Element>();
const { matches } = Element.prototype;
const { showModal } = HTMLDialogElement.prototype;

function Grab() {
  api = useToast();
  return null;
}

beforeEach(() => {
  Element.prototype.matches = function (this: Element, selector: string) {
    return selector === ':modal' ? (this as HTMLDialogElement).open === true && shownModal.has(this) : matches.call(this, selector);
  } as typeof matches;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    shownModal.add(this);
    showModal.call(this);
  };
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  Element.prototype.matches = matches;
  HTMLDialogElement.prototype.showModal = showModal;
  act(() => root?.unmount());
  mount?.remove();
  root = mount = api = null;
});

const flush = () => act(async () => {});

// Catches: a toast drawn under an open modal sheet, hidden from sight and inert; types and lint cannot see the
// browser's top layer, and the other toast tests render no dialog.
it('a toast raised under an open modal sheet is drawn inside it, as a popover over it, and back in its place once the sheet closes', async () => {
  act(() =>
    root!.render(
      <ToastProvider closeLabel="Dismiss">
        <Grab />
        <dialog data-testid="review">Review</dialog>
      </ToastProvider>,
    ),
  );
  const review = mount!.querySelector('dialog')!;
  act(() => review.showModal());
  await flush();
  act(() => void api!.add({ title: 'Filled on the venue.' }));
  await flush();
  const region = document.querySelector('[data-slot="toast-region"]')!;
  expect(review.contains(region), 'the region is inside the open sheet').toBe(true);
  expect(region.getAttribute('popover')).toBe('manual');
  expect(region.getAttribute('aria-live'), 'still heard').toBe('polite');
  expect(region.hasAttribute('role'), 'but not one of the sheet’s own statuses').toBe(false);
  expect(region.textContent).toContain('Filled on the venue.');

  act(() => review.close());
  await flush();
  const back = document.querySelector('[data-slot="toast-region"]')!;
  expect(review.contains(back), 'closed, the region leaves the sheet').toBe(false);
  expect(back.hasAttribute('popover')).toBe(false);
  expect(back.getAttribute('role')).toBe('status');
  expect(back.textContent, 'with the toast still shown').toContain('Filled on the venue.');
});

// Catches: the sheet found open is taken out in the same commit that portals the region into it; the browser
// refuses showPopover() on a disconnected popover, and the room falls to its error screen.
it('a sheet taken out in the same commit that moves the region into it leaves the room standing', async () => {
  const { showPopover } = HTMLElement.prototype;
  // External: happy-dom shows a disconnected popover; a browser throws InvalidStateError, as here.
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    if (!this.isConnected) throw new DOMException('Invalid on disconnected popover elements', 'InvalidStateError');
    showPopover.call(this);
  };
  let hide: (() => void) | null = null;
  function Sheet() {
    const [open, setOpen] = React.useState(true);
    hide = () => setOpen(false);
    return open ? <dialog data-testid="settings">Settings</dialog> : null;
  }
  try {
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss">
          <Grab />
          <Sheet />
        </ToastProvider>,
      ),
    );
    let fell: unknown = null;
    try {
      await act(async () => {
        mount!.querySelector('dialog')!.showModal();
        await Promise.resolve();
        hide!();
      });
    } catch (error) {
      fell = error;
    }
    expect(fell, 'the room does not fall to its error screen').toBeNull();
    await flush();
    act(() => void api!.add({ title: 'Saved.' }));
    await flush();
    const region = document.querySelector('[data-slot="toast-region"]')!;
    expect(region.isConnected).toBe(true);
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toContain('Saved.');
  } finally {
    HTMLElement.prototype.showPopover = showPopover;
  }
});
