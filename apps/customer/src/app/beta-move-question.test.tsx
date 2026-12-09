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
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
async function mount() {
  await act(async () => root.render(<BetaMoveQuestion />));
  await settle();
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
