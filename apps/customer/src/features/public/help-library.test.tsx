// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const world = vi.hoisted(() => ({
  answer: undefined as unknown as (procedure: string, input: unknown) => unknown,
  asked: [] as unknown[],
}));
vi.mock('../session', () => {
  const api = {
    query: async (_module: string, procedure: string, input: unknown) => {
      world.asked.push([procedure, input]);
      return world.answer(procedure, input);
    },
    mutate: async () => ({ ok: false }),
    // A call by its record reaches this double's query or mutate under the record's module and path.
    call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
      const send = (record.kind === 'query' ? api.query : api.mutate) as (
        module: string,
        path: string,
        input?: unknown,
      ) => Promise<unknown>;
      return send(record.module, record.path, input);
    },
  };
  return { useApi: () => api, useSession: () => ({ api, userId: null, session: null }) };
});
vi.mock('../more/support-contact', () => ({
  useSupportContact: () => ({ status: 'ready', email: null, phone: null, chatHours: null }),
}));

import { HelpLibraryNav } from './HelpLibrary';
import { HelpLibraryRoom as HelpLibrary } from './help/HelpLibraryRoom';

let host: HTMLDivElement, root: Root;
async function mount(node: React.ReactNode) {
  await act(async () => root.render(node));
  await act(async () => undefined);
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  world.asked = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const library = {
  categories: [
    {
      id: 'money',
      name: 'Money',
      position: 0,
      sections: [{ id: 'withdrawals', categoryId: 'money', name: 'Withdrawals', position: 0, articleCount: 1 }],
    },
  ],
};

describe('the help library screens', () => {
  it('the front door says plainly when no topic is set up, and invents none', async () => {
    world.answer = () => ({ ok: true, data: { categories: [] } });
    await mount(<HelpLibraryNav />);
    expect(host.textContent).toContain('No topics have been set up.');
    expect(host.querySelectorAll('a')).toHaveLength(0);
  });

  it('a section page lists its answers as text, a tag in the body stays characters', async () => {
    world.answer = (procedure) =>
      procedure === 'kbSection'
        ? {
            ok: true,
            data: {
              category: { id: 'money', name: 'Money' },
              section: { id: 'withdrawals', name: 'Withdrawals' },
              articles: [
                {
                  id: 'withdraw-time',
                  titleKey: 'support.kb.stored.title',
                  bodyKey: 'support.kb.stored.body',
                  version: 1,
                  title: 'How long it takes',
                  body: 'A <b>tag</b> stays text.\n\nSecond paragraph.',
                  language: 'en',
                  sectionId: 'withdrawals',
                },
              ],
            },
          }
        : { ok: true, data: library };
    await mount(<HelpLibrary at={{ kind: 'section', id: 'withdrawals' }} />);
    expect(world.asked).toContainEqual(['kbSection', { sectionId: 'withdrawals', limit: 100 }]);
    expect(host.querySelector('h1')?.textContent).toBe('Withdrawals');
    expect(host.querySelector('[data-testid="help__row"] p')?.textContent).toBe('A <b>tag</b> stays text.');
    expect(host.querySelector('b')).toBeNull();
    expect(host.querySelector('[data-testid="help__row"] a')?.getAttribute('href')).toBe('/helpdetail?id=withdraw-time');
  });
});
