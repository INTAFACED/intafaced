// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';

const userId = { read: vi.fn<() => string | null>(() => 'TEST-user'), watch: vi.fn<(tell: () => void) => void>() };
const call = vi.fn(async () => ({ ok: true, data: { frozen: false } }));
vi.mock('../live/services', () => ({ userId, api: { read: () => ({ call }) } }));
vi.mock('../live/wallet', () => ({ madeOne: vi.fn(), pick: vi.fn() }));
vi.mock('../../features/session/page-session', () => ({ pageSession: { commit: vi.fn() } }));

const { door } = await import('./door');

// Catches: a lazy sheet opening a fresh door on every visit, keeping somebody signed in after sign-out, or leaving a recovery token in history.
it('hears sign-out once and still takes recovery links when the sheet reopens', async () => {
  await door.enter({ do: 'open' });
  expect(door.door.read()).toMatchObject({ value: { at: 'in' } });
  expect((await import('./door')).door).toBe(door);
  expect(userId.watch).toHaveBeenCalledOnce();
  userId.read.mockReturnValue(null);
  userId.watch.mock.calls[0]![0]();
  expect(door.door.read()).toMatchObject({ value: { at: 'outside' } });
  call.mockClear();
  for (const [href, path, action] of [
    ['/completePasswordReset?code=TEST-code', '/findPwd', 'new password'],
    ['/findPwd/?code=TEST-code', '/findPwd', 'new password'],
    ['/recover-account?token=TEST-token', '/cannot-sign-in', 'get back in'],
    ['/findPwd?at=recovery-link&token=TEST-token', '/cannot-sign-in', 'get back in'],
  ] as const) {
    history.replaceState(null, '', href);
    await door.enter({ do: 'open', help: true });
    expect(location.pathname + location.search + location.hash).toBe(path);
    expect(door.door.read()).toMatchObject({ value: { at: 'link', for: action, dead: null } });
  }
  expect(call).not.toHaveBeenCalled();
});
