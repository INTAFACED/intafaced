// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORT_CONTACT_CHANNELS, SUPPORT_KB_LIBRARY } from '@intafaced/contracts/support-desk-settings-procedures';
import { SUPPORT_GET_KB, SUPPORT_KB_POPULAR } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_KB_TOPIC } from '@intafaced/contracts/support-kb-browse-procedures';
import { NOTIFY_STATUS_PAGE_READ } from '@intafaced/contracts/notify-status-page-procedures';
import { TestSessionProvider } from '../session';
import { PublicHelp } from './PublicHelp';

const ARTICLE = {
  id: 'kb-fees-1',
  title: 'How trading fees work',
  body: 'Fees depend on your 30-day trading volume.\n\n## Tiers\n\nHigher volume lowers your fee tier.',
  sectionId: null,
  version: 1,
  locale: 'en',
  updatedAt: '2026-12-10T10:00:00.000Z',
};

const api = {
  call: async (record: { path: string }) => {
    if (record.path === SUPPORT_KB_LIBRARY.path) return { ok: true, data: { categories: [] } };
    if (record.path === SUPPORT_KB_POPULAR.path) return { ok: true, data: [ARTICLE] };
    if (record.path === SUPPORT_GET_KB.path) return { ok: true, data: ARTICLE };
    if (record.path === SUPPORT_KB_TOPIC.path) return { ok: true, data: null };
    if (record.path === SUPPORT_CONTACT_CHANNELS.path)
      return { ok: true, data: { email: null, phone: null, chatHours: null, replyTime: null } };
    if (record.path === NOTIFY_STATUS_PAGE_READ.path) return { ok: true, data: { overall: 'operational' } };
    return { ok: true, data: [] };
  },
  rest: async () => ({ ok: true, data: [] }),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('V2 Help & Help Detail reading rail (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: "Ask a person" moving out from directly under the /help search bar inside .app-helphead.
  it('places Ask a person directly under /help search inside .app-helphead (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    history.replaceState(null, '', '/help');
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: null, session: null, api }}>
          <PublicHelp />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const head = host.querySelector('.app-helphead');
    const search = head?.querySelector('[data-testid="help-search"]');
    const ask = head?.querySelector('[data-testid="help-ask"]');
    expect(search).not.toBeNull();
    expect(ask).not.toBeNull();
    expect(Boolean(search!.compareDocumentPosition(ask!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(ask!.textContent).toContain('Ask a person');
  });

  // Catches: /helpdetail dropping its 760px editorial reading rail container (article.app-article[data-reading-rail="760"]).
  it('gives /helpdetail a clean 760px editorial reading rail (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    history.replaceState(null, '', `/helpdetail?id=${ARTICLE.id}`);
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: null, session: null, api }}>
          <PublicHelp />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const article = host.querySelector('article.app-article[data-reading-rail="760"]');
    expect(article).not.toBeNull();
    expect(article?.textContent).toContain('How trading fees work');
  });
});
