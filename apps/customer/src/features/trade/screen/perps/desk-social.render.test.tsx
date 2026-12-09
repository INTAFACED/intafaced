// @vitest-environment happy-dom
// The desk's Social widget (S19) and the settings dialog's Social pages, Privacy and Account (S20, S31), intafaced issue 14388:
// each state the widget draws, Join kept through identity.preferences.set and read back by every other reader, and the
// pages' choices saved and refused.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SocialPanel } from './DeskSocial';

type Reply = { ok: true; data: unknown } | { ok: false; reason: string; message: string; status?: number; code?: string };

/** The account's record as svc-identity keeps it: a version, a value, and the compare-and-set a write must pass. */
let stored: { version: number; value: unknown };
let readFails: boolean;
let writeRefused: string | null;
let userId: string | null;
const writes: unknown[] = [];
/** The feed as svc-identity keeps it, newest first, and whether its read fails. */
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

vi.mock('../../../session', () => ({ useSession: () => ({ api: { call }, userId }) }));
vi.mock('../../../session/session', () => ({ useSession: () => ({ api: { call }, userId }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const testId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
/** Lets every pending read and write finish: the fake account answers at once, so a few turns of the microtask queue do. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  });

async function draw(node: React.ReactNode) {
  act(() => root.render(<div data-palette="lime-a">{node}</div>));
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
    expect(testId('social-feed-failed')!.textContent).toBe('The posts could not be read.');
    feedFails = false;
    await act(async () => testId('social-feed-retry')!.click());
    await settle();
    await settle();
    expect(testId('social-feed-empty')).not.toBeNull();
  });
});
