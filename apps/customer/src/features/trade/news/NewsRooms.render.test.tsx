// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { CalendarRoom } from './NewsRooms';
import type { CalendarEvent } from './news-model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
async function show(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
}

// TEST items only.
const events: CalendarEvent[] = [
  {
    id: 'e1',
    title: 'TEST release',
    country: 'XX',
    priority: 'high',
    releaseAt: '2026-10-21T08:00:00Z',
    actual: '3.2',
    forecast: '3.1',
    previous: '3.0',
  },
  {
    id: 'e2',
    title: 'TEST no forecast',
    country: 'XX',
    priority: 'low',
    releaseAt: '2026-10-22T08:00:00Z',
    actual: null,
    forecast: null,
    previous: null,
  },
  { id: 'e3', title: 'TEST untimed', country: 'YY', priority: 'low', releaseAt: null, actual: null, forecast: null, previous: null },
];

describe('Economic calendar', () => {
  it('reads "not published" for a blank forecast, colours only a published pair, and counts untimed events apart', async () => {
    await show(<CalendarRoom events={events} />);
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.querySelector('td[data-surprise]')?.getAttribute('data-surprise')).toBe('above');
    expect(rows[1]!.textContent).toContain('not published');
    expect(rows[1]!.querySelector('td[data-surprise]')?.getAttribute('data-surprise')).toBe('none');
    expect(host.textContent).toContain('1 event has no release time and is not placed on the timeline.');
  });
});
