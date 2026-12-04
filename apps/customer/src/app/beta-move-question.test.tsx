// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../shared/preferences', async (original) => {
  const real = await original<typeof import('../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { ANSWER_PATH, BetaMoveQuestion } from './BetaMoveQuestion';

/** The beta front's answer path as a double: one kept answer, read back by GET, replaced by POST. */
let kept: Record<string, unknown> = { answer: null };
let refuse = false;
const sent: unknown[] = [];
const fetchDouble = vi.fn(async (url: string, init?: RequestInit) => {
  expect(url).toBe(ANSWER_PATH);
  if (init?.method === 'POST') {
    if (refuse) return new Response('no', { status: 500 });
    const body = JSON.parse(String(init.body));
    sent.push(body);
    kept = { ...body, at: '2026-12-02T10:00:00.000Z' };
    return Response.json(kept);
  }
  return Response.json(kept);
});

let host: HTMLDivElement, root: Root;
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const text = () => host.textContent ?? '';
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
async function mount() {
  await act(async () => root.render(<BetaMoveQuestion />));
  await settle();
}
async function type(value: string) {
  const area = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const click = (el: HTMLElement) => act(async () => el.click());

beforeEach(() => {
  kept = { answer: null };
  refuse = false;
  sent.length = 0;
  sessionStorage.clear();
  vi.stubGlobal('fetch', fetchDouble);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('the beta closing question', () => {
  it('asks "Would you move your trading here?" with Yes, Not yet and No, and a why', async () => {
    await mount();
    expect(host.querySelector('h2')!.textContent).toBe('Would you move your trading here?');
    expect([...host.querySelectorAll('[data-testid="beta-move-answers"] button')].map((b) => b.textContent)).toEqual([
      'Yes',
      'Not yet',
      'No',
    ]);
    expect(host.querySelector('textarea')).not.toBeNull();
  });

  it('keeps the answer and its why, and shows the kept answer on the next visit', async () => {
    await mount();
    await click(button('Not yet'));
    expect(button('Not yet').getAttribute('aria-pressed')).toBe('true');
    await type('I want lower fees first.');
    await click(button('Send answer'));
    await settle();
    expect(sent).toEqual([{ answer: 'not-yet', why: 'I want lower fees first.' }]);
    expect(host.querySelector('[data-testid="beta-move-done"]')!.getAttribute('data-answer')).toBe('not-yet');
    expect(text()).toContain('Thank you. Your answer is kept: Not yet.');

    // A new visit reads the kept answer back instead of asking again; the tester may change it.
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(host.querySelector('[data-testid="beta-move-done"]')!.getAttribute('data-answer')).toBe('not-yet');
    await click(button('Change your answer'));
    expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('I want lower fees first.');
    await click(button('Yes'));
    await click(button('Send answer'));
    await settle();
    expect(sent.at(-1)).toEqual({ answer: 'yes', why: 'I want lower fees first.' });
  });

  it('asks for a choice before sending, and says so when the answer does not reach the beta', async () => {
    await mount();
    await click(button('Send answer'));
    expect(text()).toContain('Choose an answer first.');
    expect(sent).toEqual([]);
    refuse = true;
    await click(button('No'));
    await click(button('Send answer'));
    await settle();
    expect(host.querySelector('[data-testid="beta-move-failed"]')!.textContent).toBe('Your answer did not reach us. Try again.');
    expect(button('No').getAttribute('aria-pressed')).toBe('true');
  });

  it('is put away with Not now, and stays away on the next draw of this visit (#12928)', async () => {
    await mount();
    await click(button('Not now'));
    expect(host.querySelector('[data-testid="beta-move-question"]')).toBeNull();
    expect(sent).toEqual([]);
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    expect(host.querySelector('[data-testid="beta-move-question"]')).toBeNull();
  });
});
