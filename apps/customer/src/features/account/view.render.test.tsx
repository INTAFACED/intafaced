// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../trade', () => ({ useVenueMode: () => ({ mode: 'off' }) }));

import { View } from './View';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Settings (/view)', () => {
  // Catches: /view falling back to the old kit's settings template; the journeys read its words, which both looks carry, not the app scope.
  it('is drawn in the app system: Display as its head, no Simple or Pro view to pick, and its choices as native controls by their labels', () => {
    act(() => root.render(<View />));
    const scope = host.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Display');
    expect([...(scope?.querySelectorAll('section.app-panel h2') ?? [])].map((h) => h.textContent)).toEqual([
      'General',
      'Appearance',
      'Money',
      'Charts and trading',
      'Trading',
    ]);
    expect(scope?.querySelector('[role="group"][aria-label="Default view"]')).toBeNull();
    const labelled = (name: string) => [...(scope?.querySelectorAll('label') ?? [])].find((label) => label.textContent?.trim() === name);
    for (const name of ['Display currency', 'Time zone', 'Language', 'Up colour', 'Quick sizes']) {
      const label = labelled(name);
      const control = label?.htmlFor ? scope?.querySelector('#' + CSS.escape(label.htmlFor)) : null;
      expect(control?.tagName, name).toMatch(/^(SELECT|INPUT)$/);
    }
    expect(labelled('Hide balance values')?.querySelector('input[type="checkbox"]')).not.toBeNull();
  });
});
