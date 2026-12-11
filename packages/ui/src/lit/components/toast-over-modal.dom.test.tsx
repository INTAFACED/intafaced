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

// Catches: the room crashing when its modal is taken out before the region's portal into it commits: a browser
// throws on showPopover() for a disconnected element; the other tests see the modal's notices in step, never late.
it('a modal taken out before the toast region is drawn into it leaves the room standing, the region back in its place', async () => {
  const { showPopover } = HTMLElement.prototype;
  const Observer = globalThis.MutationObserver;
  const notices: (() => void)[] = [];
  class HeldObserver implements MutationObserver {
    constructor(private readonly look: MutationCallback) {}
    observe() {
      notices.push(() => this.look([], this));
    }
    disconnect() {}
    takeRecords(): MutationRecord[] {
      return [];
    }
  }
  globalThis.MutationObserver = HeldObserver;
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    if (!this.isConnected) throw new DOMException("Failed to execute 'showPopover': disconnected", 'InvalidStateError');
    showPopover?.call(this);
  };
  try {
    act(() =>
      root!.render(
        <ToastProvider closeLabel="Dismiss">
          <Grab />
        </ToastProvider>,
      ),
    );
    const notice = () => notices.forEach((n) => n());
    const sheet = document.createElement('dialog');
    document.body.append(sheet);
    act(() => {
      sheet.showModal();
      notice();
      sheet.remove();
    });
    act(() => notice());
    act(() => void api!.add({ title: 'Filled on the venue.' }));
    await flush();
    const region = document.querySelector('[data-slot="toast-region"]')!;
    expect(region.isConnected).toBe(true);
    expect(region.textContent).toContain('Filled on the venue.');
  } finally {
    HTMLElement.prototype.showPopover = showPopover;
    globalThis.MutationObserver = Observer;
  }
});
