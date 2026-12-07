// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageMenu } from './LanguageMenu';
import { currentPreferences, savePreferences } from './preferences';
import { defineCopy } from './i18n';

// TEST data: an English-only feature beside a written one, so the share is partial as it is in the real app.
defineCopy('test.language.partial', { a: 'One', b: 'Two', c: 'Three', d: 'Four' }, { es: { a: 'Uno' } });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const chosen: string[] = [];

async function show(keptIn: 'browser' | 'account' | 'not-saved' = 'browser') {
  await act(async () =>
    root.render(
      <LanguageMenu
        keptIn={keptIn}
        onSelect={(language) => {
          chosen.push(language);
          savePreferences({ language });
        }}
      />,
    ),
  );
}
const select = () => host.querySelector<HTMLSelectElement>('select')!;
const pick = (value: string) =>
  act(async () => {
    select().value = value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  chosen.length = 0;
  savePreferences({ language: 'en' });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('language menu', () => {
  it('signed out, choosing Spanish stores it in the browser, sends nothing and says so', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    await show('browser');
    expect(host.querySelector('[data-language-kept="browser"]')?.textContent).toBe('Saved in this browser only.');
    await pick('es');
    expect(chosen).toEqual(['es']);
    expect(currentPreferences().language).toBe('es');
    expect(fetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps a language with no written copy as the stored choice and says the app shows English', async () => {
    await show();
    await pick('de');
    expect(currentPreferences().language).toBe('de');
    expect(host.querySelector('[data-language-note]')?.textContent).toContain('Deutsch has no written copy');
    expect(host.querySelector('[data-language-note]')?.textContent).toContain('shows English');
    expect(host.querySelector('[data-language-machine]')).toBeNull();
  });
});
