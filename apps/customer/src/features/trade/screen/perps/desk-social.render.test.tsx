// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocialAccountPage, SocialPanel } from './DeskSocial';
import { TestSessionProvider } from '../../../session';

type Reply = { ok: true; data: unknown } | { ok: false; reason: string; message: string; status?: number; code?: string };

let stored: { version: number; value: unknown };
let readFails: boolean;
let writeRefused: string | null;
let userId: string | null;
const writes: unknown[] = [];
let feed: Array<{ id: string; author: string | null; mine: boolean; body: string; createdAt: string }>;
let feedFails: boolean;
const posted: unknown[] = [];

const call = vi.fn(async (record: { name: string }, input: Record<string, unknown>): Promise<Reply> => {
  if (record.name === 'identity.profile.get') return { ok: true, data: { displayName: 'Ada', locale: 'en', region: null, version: 1 } };
  if (record.name === 'identity.preferences.get') {
    if (readFails) return { ok: false, reason: 'unreachable', message: 'down' };
    return { ok: true, data: { namespace: 'social.settings', ...stored } };
  }
  if (record.name === 'identity.preferences.set') {
    writes.push(input);
    if (writeRefused) return { ok: false, reason: 'refused', message: writeRefused, code: writeRefused, status: 400 };
    if (input.ifVersion !== stored.version) return { ok: false, reason: 'refused', message: 'preferences.version_conflict', status: 409 };
    stored = { version: stored.version + 1, value: input.value };
    return { ok: true, data: { namespace: 'social.settings', ...stored, outcome: 'stored' } };
  }
  if (record.name === 'identity.social.feed') {
    if (feedFails) return { ok: false, reason: 'unreachable', message: 'down' };
    return { ok: true, data: { posts: feed } };
  }
  if (record.name === 'identity.social.post') {
    posted.push(input);
    const post = {
      id: `00000000-0000-4000-8000-00000000000${feed.length}`,
      author: 'Ada',
      mine: true,
      body: String(input.body),
      createdAt: '2026-12-08T10:00:00.000Z',
    };
    feed = [post, ...feed];
    return { ok: true, data: post };
  }
  throw new Error(`unexpected call ${record.name}`);
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const testId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  });

async function draw(node: React.ReactNode) {
  act(() =>
    root.render(
      <TestSessionProvider value={{ api: { call }, userId }}>
        <div data-palette="lime-a">{node}</div>
      </TestSessionProvider>,
    ),
  );
  await settle();
  await settle();
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  stored = { version: 0, value: null };
  readFails = false;
  writeRefused = null;
  userId = 'user-14388';
  writes.length = 0;
  posted.length = 0;
  feed = [];
  feedFails = false;
  call.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the Social widget', () => {
  it('shows the join gate to a person who has not joined, and Join keeps joined on the account', async () => {
    await draw(
      <>
        <SocialPanel />
        <SocialPanel />
      </>,
    );
    expect(all('social-widget-body').map((el) => el.dataset.state)).toEqual(['gate', 'gate']);
    expect(testId('social-empty-state')!.textContent).toBe(
      'Join Social to read and write posts with people on INTAFACED. You can leave at any time.',
    );
    await act(async () => all('social-join')[0]!.click());
    await settle();
    await settle();
    expect(writes).toEqual([
      { namespace: 'social.settings', value: { joined: true }, ifVersion: 0, clientRequestId: 'social-settings:user-14388:0:j-' },
    ]);
    expect(all('social-widget-body').map((el) => el.dataset.state)).toEqual(['feed', 'feed']);
    expect(testId('social-feed-empty')!.textContent).toBe('No posts to show. Write the first one above.');
  });

  it('opens on the feed for a person who joined on another device, with everyone’s posts and a box to post in', async () => {
    stored = { version: 4, value: { joined: true } };
    feed = [
      { id: '00000000-0000-4000-8000-000000000002', author: 'Bo', mine: false, body: 'Hello desk', createdAt: '2026-12-08T09:00:00.000Z' },
      { id: '00000000-0000-4000-8000-000000000001', author: null, mine: false, body: 'Quiet one', createdAt: '2026-12-08T08:00:00.000Z' },
    ];
    await draw(<SocialPanel />);
    expect(testId('social-widget-body')!.dataset.state).toBe('feed');
    expect(testId('social-join')).toBeNull();
    const items = [...host.querySelectorAll('article')].map((el) => el.querySelector('.pd-social-body')!.textContent);
    expect(items).toEqual(['Hello desk', 'Quiet one']);
    expect(host.querySelectorAll('article')[1]!.textContent).toContain('A member with a private profile');
    expect(host.querySelector('textarea')).not.toBeNull();
  });

  it('posts what was written with its business key, clears the box, and reads the post back into the feed', async () => {
    stored = { version: 1, value: { joined: true } };
    await draw(<SocialPanel />);
    const box = host.querySelector('textarea')!;
    expect(testId('social-post')!.hasAttribute('disabled')).toBe(true);
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, '  First words ');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => testId('social-post')!.click());
    await settle();
    await settle();
    expect(posted).toEqual([{ body: 'First words', clientRequestId: expect.stringMatching(/^social-post:user-14388:0:/) }]);
    expect(host.querySelector('textarea')!.value).toBe('');
    expect([...host.querySelectorAll('article')].map((el) => el.textContent)).toEqual([expect.stringContaining('First words')]);
    expect(host.querySelector('article')!.textContent).toContain('You');
  });

  it('says an unread feed and reads it again on Try again', async () => {
    stored = { version: 1, value: { joined: true } };
    feedFails = true;
    await draw(<SocialPanel />);
    expect(testId('social-feed-failed')!.textContent).toBe('The posts didn’t load.');
    feedFails = false;
    await act(async () => testId('social-feed-retry')!.click());
    await settle();
    await settle();
    expect(testId('social-feed-empty')).not.toBeNull();
  });
});

describe('the Social settings pages', () => {
  it('Account shows the profile’s name, joins and leaves, and the widget follows', async () => {
    await draw(
      <>
        <SocialAccountPage />
        <SocialPanel />
      </>,
    );
    expect(testId('perps-settings-social-name')!.textContent).toBe('Ada');
    expect(testId('perps-settings-social-status')!.textContent).toBe('Not joined');
    await act(async () => testId('perps-settings-social-join')!.click());
    await settle();
    await settle();
    expect(testId('perps-settings-social-status')!.textContent).toBe('Joined');
    expect(testId('social-widget-body')!.dataset.state).toBe('feed');
    await act(async () => testId('perps-settings-social-join')!.click());
    await settle();
    await settle();
    expect(stored).toEqual({ version: 2, value: {} });
    expect(testId('social-widget-body')!.dataset.state).toBe('gate');
  });
});
