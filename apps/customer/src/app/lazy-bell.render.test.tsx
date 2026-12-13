// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import type { BellProps } from '../features/notifications/screen/BellPopover';
import { bellLoadedBy } from './LazyBell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function LoadedBell({ openAtStart = false }: BellProps) {
  return (
    <>
      <button type="button" data-testid="tb-bell" aria-label="Notifications, 1 unread" />
      {openAtStart ? <div data-testid="nf-pop" /> : null}
    </>
  );
}

function heldChunk() {
  let arrive: () => void = () => undefined;
  const arrived = new Promise<{ default: typeof LoadedBell }>((resolve) => {
    arrive = () => resolve({ default: LoadedBell });
  });
  return { load: () => arrived, arrive: () => arrive(), arrived };
}

async function drawn(Bell: ReturnType<typeof bellLoadedBy>) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const mounted = root;
  await act(async () => mounted.render(<Bell path="/home" />));
}

const bellLabel = () => document.querySelector('[data-testid="tb-bell"]')?.getAttribute('aria-label');
const inboxOpen = () => document.querySelector('[data-testid="nf-pop"]') !== null;

it('J-home-ia-11 #4 (issue 15713): a press on the bell while its popover is still loading opens the inbox once it loads', async () => {
  const chunk = heldChunk();
  await drawn(bellLoadedBy(chunk.load));
  expect(bellLabel(), 'the stand-in bell is drawn while the popover loads').toBe('Notifications');
  await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]')!.click());
  expect(inboxOpen(), 'nothing opens before the popover arrives').toBe(false);

  chunk.arrive();
  await act(async () => {
    await chunk.arrived;
  });
  expect(bellLabel(), 'the loaded bell replaced the stand-in').toBe('Notifications, 1 unread');
  expect(inboxOpen(), 'the early press opened the inbox').toBe(true);
});

// Catches: the kept press wired the wrong way round (open by default, or set on load), so the inbox covers Home on every
// page open; types and lint accept either boolean, and the J-home-ia-11 browser steps press the bell before looking.
it('a bell that loads unpressed draws closed', async () => {
  const chunk = heldChunk();
  await drawn(bellLoadedBy(chunk.load));
  chunk.arrive();
  await act(async () => {
    await chunk.arrived;
  });
  expect(bellLabel()).toBe('Notifications, 1 unread');
  expect(inboxOpen()).toBe(false);
});
