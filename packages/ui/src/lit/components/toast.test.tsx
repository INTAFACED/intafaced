// Toast: a polite live region that is in the page before any toast arrives, and a hook that refuses to work without it.
// Raising, closing and the timer run in a page: apps/customer/src/app/kit/volt-kit.render.test.tsx.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { components } from '../contracts.js';
import { ToastProvider, useToast } from './toast.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

function Raises() {
  const toast = useToast();
  return <button type="button">{typeof toast.add}</button>;
}

describe('Toast', () => {
  it('draws its polite live region, empty, after the room, so the first toast is announced too', () => {
    const out = html(
      <ToastProvider closeLabel="Dismiss">
        <main>Room</main>
      </ToastProvider>,
    );
    expect(out).toBe('<main>Room</main><div class="lit-toasts" role="status" aria-live="polite" data-slot="toast-region"></div>');
  });

  it('hands its parts a way to raise one', () => {
    expect(
      html(
        <ToastProvider closeLabel="Dismiss">
          <Raises />
        </ToastProvider>,
      ),
    ).toContain('<button type="button">function</button>');
  });

  it("a room's own provider nested in the app's host draws its own region inside it, and the contract says so (#13677)", () => {
    const out = html(
      <ToastProvider closeLabel="Dismiss">
        <ToastProvider closeLabel="Dismiss">
          <main>Pay</main>
        </ToastProvider>
      </ToastProvider>,
    );
    const region = '<div class="lit-toasts" role="status" aria-live="polite" data-slot="toast-region"></div>';
    expect(out).toBe(`<main>Pay</main>${region}${region}`);
    expect(components.Toast).not.toMatch(/ToastProvider once/);
    expect(components.Toast).toMatch(/one ToastProvider host, plus a room's own nested one/);
  });

  it('refuses to be used without a provider, naming the fix', () => {
    expect(() => html(<Raises />)).toThrow(/needs a ToastProvider/);
  });
});
