import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep } from '@intafaced/contracts/sleep';
import {
  REFRESH_RETRY_MS,
  REFRESH_TIMEOUT_MS,
  createSessionController,
  createSessionRefresher,
  type ChannelLike,
  type LockManagerLike,
} from './session-restore';

const WORD_AND_REFRESH_MS = 2_000;
const USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'rt-secret-that-must-never-reach-the-page';
type Call = { url: string; init: RequestInit };

const FIXED_NOW_MS = Date.parse('2026-12-01T00:00:00Z');
const nowMs = () => vi.getMockedSystemTime()?.getTime() ?? FIXED_NOW_MS;

const session = (token: string, expiresInMs = 900_000) => ({
  userId: USER,
  accessToken: token,
  expiresAt: new Date(nowMs() + expiresInMs).toISOString(),
});
const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200 });
const refusal = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { message: code, data: { intafacedCode: code } } }), { status });

function fakeFetch(answer: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return answer(call, calls.length);
  }) as typeof fetch;
  return { calls, fetcher };
}
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const names: string[] = [];
  const manager: LockManagerLike = {
    request(name, callback) {
      names.push(name);
      const run = tail.then(callback, callback);
      tail = run.catch(() => undefined);
      return run as never;
    },
  };
  return { manager, names };
}

describe('single flight', () => {
  it('serialises two tabs through one Web Lock so their requests never overlap', async () => {
    const { manager, names } = fakeLocks();
    let active = 0,
      peak = 0;
    let firstArrived!: () => void;
    const arrived = new Promise<void>((resolve) => {
      firstArrived = resolve;
    });
    let releaseFirst!: () => void;
    const holdFirst = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const { calls, fetcher } = fakeFetch(async (_call, n) => {
      peak = Math.max(peak, ++active);
      if (n === 1) {
        firstArrived();
        await holdFirst;
      }
      active -= 1;
      return ok(session('tab' + n));
    });
    const tabA = createSessionRefresher({ fetch: fetcher, locks: manager, retryDelayMs: 0 });
    const tabB = createSessionRefresher({ fetch: fetcher, locks: manager, retryDelayMs: 0 });
    const pending = Promise.all([tabA.refresh(), tabB.refresh()]);
    await arrived;
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    releaseFirst();
    const outcomes = await pending;
    expect(outcomes.map((o) => o.kind)).toEqual(['session', 'session']);
    expect(calls).toHaveLength(2);
    expect(peak).toBe(1);
    expect(new Set(names)).toEqual(new Set(['ifc-session-refresh']));
  });
});

describe('session controller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  function build(
    answer: (call: Call, n: number) => Response | Promise<Response>,
    logout = vi.fn(async () => ({ ok: true as const, data: { ok: true as const } })),
  ) {
    const net = fakeFetch(answer);
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      logout,
      openChannel: () => null,
    });
    return { ...net, controller, logout };
  }
  it.each([
    ['session_invalid', () => refusal(401, 'auth.session_invalid')],
    ['session_reused', () => refusal(401, 'auth.session_reused')],
    ['403', () => refusal(403, 'edge.origin_not_allowed')],
  ])('boot %s ends signed out without a session and stops waiting', async (_label, answer) => {
    const { controller } = build(answer);
    await controller.start();
    expect(controller.getState()).toMatchObject({ session: null, restoring: false, restoreFailed: false });
    controller.stop();
  });
  it('a sign-in during the boot refresh wins over the late answer', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { controller } = build(async () => {
      await gate;
      return ok(session('late-cookie-session'));
    });
    const booting = controller.start();
    controller.commit(session('typed-password'));
    release();
    await booting;
    expect(controller.getState().session?.accessToken).toBe('typed-password');
    controller.stop();
  });
  it('a logout during the boot refresh is not undone by the late answer', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { controller } = build(async () => {
      await gate;
      return ok(session('late'));
    });
    const booting = controller.start();
    controller.clear();
    release();
    await booting;
    expect(controller.getState()).toMatchObject({ session: null, restoring: false });
    controller.stop();
  });
  it('silent refresh that the server refuses signs the user out; an outage keeps the session and retries', async () => {
    const refused = build((_call, n) => (n === 1 ? ok(session('t1', 60_000)) : refusal(401, 'auth.session_invalid')));
    await refused.controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(refused.controller.getState().session).toBeNull();
    refused.controller.stop();

    const outage = build((_call, n) =>
      n === 1 ? ok(session('t1', 60_000)) : n <= 7 ? new Response('', { status: 503 }) : ok(session('t8', 900_000)),
    );
    await outage.controller.start();
    await vi.advanceTimersByTimeAsync(31_050);
    expect(outage.calls).toHaveLength(3);
    expect(outage.controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(outage.calls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(outage.calls).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(outage.calls).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(outage.calls).toHaveLength(7);
    await vi.advanceTimersByTimeAsync(18_000);
    expect(outage.calls).toHaveLength(7);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(outage.calls).toHaveLength(8);
    expect(outage.controller.getState().session?.accessToken).toBe('t8');
    outage.controller.stop();
  });
  it('a tab that slept past its token refreshes on the 401 instead of signing out; a refused refresh still signs out', async () => {
    const slept = build((_call, n) => ok(session('t' + n, 60_000)));
    await slept.controller.start();
    vi.setSystemTime(nowMs() + 30 * 60_000);
    slept.controller.unauthorized('t1');
    expect(slept.controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(slept.calls).toHaveLength(2);
    expect(slept.controller.getState().session?.accessToken).toBe('t2');
    slept.controller.unauthorized('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(slept.calls).toHaveLength(2);
    slept.controller.stop();

    const offline = build((_call, n) =>
      n === 1 ? ok(session('t1', 60_000)) : n <= 3 ? new Response('', { status: 503 }) : ok(session('t' + n)),
    );
    await offline.controller.start();
    await vi.advanceTimersByTimeAsync(31_050);
    expect(offline.calls).toHaveLength(3);
    vi.setSystemTime(nowMs() + 60_000);
    offline.controller.unauthorized('t1');
    expect(offline.controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(offline.calls).toHaveLength(4);
    expect(offline.controller.getState().session?.accessToken).toBe('t4');
    offline.controller.stop();

    const ended = build((_call, n) => (n === 1 ? ok(session('t1', 60_000)) : refusal(401, 'auth.session_invalid')));
    await ended.controller.start();
    vi.setSystemTime(nowMs() + 30 * 60_000);
    ended.controller.unauthorized('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(ended.controller.getState().session).toBeNull();
    ended.controller.stop();
  });
  it('logout clears memory at once, then asks the server with the cookie so it can be cleared', async () => {
    const { controller, logout } = build(() => ok(session('boot')));
    await controller.start();
    const seen: Array<string | undefined> = [];
    controller.subscribe(() => seen.push(controller.getState().session?.accessToken));
    const result = await controller.logout();
    expect(result.ok).toBe(true);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toMatchObject({ session: null, restoring: false });
    expect(seen).toEqual([undefined]);
    controller.stop();
  });
  it('logout drops the trading-session key this tab holds (J-wallet-22 #8): nothing on the device signs with it after', async () => {
    const m = new Map<string, string>([
      ['intafaced.venue-session-key:u-1', '{"address":"0x1"}'],
      ['intafaced.other', 'kept'],
    ]);
    const sessionStorage = {
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => void m.delete(k),
    };
    vi.stubGlobal('window', { sessionStorage });
    try {
      const { controller } = build(() => ok(session('boot')));
      await controller.start();
      expect(m.has('intafaced.venue-session-key:u-1')).toBe(true);
      await controller.logout();
      expect([...m.keys()]).toEqual(['intafaced.other']);
      controller.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('logout waits for a refresh already in flight, so a late Set-Cookie cannot undo the clear', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const logout = vi.fn(async () => {
      order.push('logout');
      return { ok: true as const, data: { ok: true as const } };
    });
    const { controller } = build(async (_call, n) => {
      if (n === 1) return ok(session('t1', 60_000));
      await gate;
      order.push('refresh-settled');
      return ok(session('t2'));
    }, logout);
    await controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    const leaving = controller.logout();
    await Promise.resolve();
    expect(logout).not.toHaveBeenCalled();
    release();
    await leaving;
    expect(order).toEqual(['refresh-settled', 'logout']);
    expect(controller.getState().session).toBeNull();
    controller.stop();
  });
  it('never writes to localStorage or sessionStorage, and never logs, while restoring or refreshing', async () => {
    const writes: string[] = [];
    const storage = {
      getItem: () => null,
      setItem: (k: string) => void writes.push(k),
      removeItem: () => undefined,
      clear: () => undefined,
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { controller } = build((_call, n) => ok({ ...session('t' + n, 60_000), refreshToken: SECRET }));
    await controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    await controller.logout();
    expect(writes).toEqual([]);
    expect(JSON.stringify(controller.getState())).not.toContain(SECRET);
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    controller.stop();
    logs.forEach((spy) => spy.mockRestore());
  });
});

describe('lost reply recovery (server reuse grace is 10 s)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('gives up on a silent request after 5 s, not 15 s, and retries once 1.5 s later', async () => {
    expect([REFRESH_TIMEOUT_MS, REFRESH_RETRY_MS]).toEqual([5_000, 1_500]);
    const sent: number[] = [];
    const t0 = nowMs();
    const aborted: boolean[] = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      sent.push(nowMs() - t0);
      if (sent.length > 1) return ok(session('recovered'));
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => {
          aborted.push(true);
          reject(new DOMException('aborted', 'AbortError'));
        }),
      );
    }) as typeof fetch;
    const pending = createSessionRefresher({ fetch: fetcher, locks: null }).refresh();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(aborted).toEqual([true]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await pending).toMatchObject({ kind: 'session', session: { accessToken: 'recovered' } });
    expect(sent).toEqual([0, 6_500]);
    expect(sent[1]!).toBeLessThan(10_000);
  });
});

describe('server-ended sessions and boot outages', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function build(answer: (n: number) => Response) {
    const net = fakeFetch((_call, n) => answer(n));
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      openChannel: () => null,
    });
    return { ...net, controller };
  }
  it.each([
    ['auth.session_reused', 401, 'reused'],
    ['auth.account_frozen', 403, 'frozen'],
  ])('boot %s is surfaced as a notice', async (code, status, notice) => {
    const { controller } = build(() => refusal(status, code));
    await controller.start();
    expect(controller.getState()).toEqual({ session: null, restoring: false, restoreFailed: false, notice });
    controller.commit(session('signed-in-again'));
    expect(controller.getState().notice).toBeNull();
    controller.stop();
  });
  it('a silent refresh answered with session_reused signs out with the notice', async () => {
    const { controller } = build((n) => (n === 1 ? ok(session('t1', 60_000)) : refusal(401, 'auth.session_reused')));
    await controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(controller.getState()).toMatchObject({ session: null, notice: 'reused' });
    controller.stop();
  });
  it('a boot outage keeps the cookie and offers Retry; Retry restores', async () => {
    const { controller, calls } = build((n) => (n <= 2 ? new Response('', { status: 503 }) : ok(session('back'))));
    await controller.start();
    expect(controller.getState()).toEqual({ session: null, restoring: false, restoreFailed: true, notice: null });
    const retrying = controller.retryRestore();
    expect(controller.getState()).toMatchObject({ restoring: true, restoreFailed: false });
    await retrying;
    expect(controller.getState().session?.accessToken).toBe('back');
    expect(calls).toHaveLength(3);
    controller.stop();
  });
});

describe('tabs talking over the session channel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function bus() {
    const open = new Set<ChannelLike>();
    return () => {
      const channel: ChannelLike = {
        onmessage: null,
        postMessage(message) {
          for (const other of open) if (other !== channel) other.onmessage?.({ data: message });
        },
        close() {
          open.delete(channel);
        },
      };
      open.add(channel);
      return channel;
    };
  }
  function tab(open: () => ChannelLike, answer: (n: number) => Response) {
    const net = fakeFetch((_call, n) => answer(n));
    const logout = vi.fn(async () => ({ ok: true as const, data: { ok: true as const } }));
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      logout,
      openChannel: open,
    });
    return { ...net, controller, logout };
  }
  it('logout in one tab signs the other tab out without a second server call', async () => {
    const open = bus();
    const a = tab(open, () => ok(session('a'))),
      b = tab(open, () => ok(session('b')));
    await Promise.all([a.controller.start(), b.controller.start()]);
    await a.controller.logout();
    expect(b.controller.getState().session).toBeNull();
    expect(a.logout).toHaveBeenCalledTimes(1);
    expect(b.logout).not.toHaveBeenCalled();
    a.controller.stop();
    b.controller.stop();
  });
  it('a reload in one tab gives the other tab the new token, so the replaced one never signs it out (#13272)', async () => {
    const open = bus();
    const a = tab(open, () => ok(session('first')));
    await a.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const reloaded = tab(open, () => ok(session('second')));
    await reloaded.controller.start();
    a.controller.unauthorized('first');
    expect(a.controller.getState().session?.accessToken).toBe('second');
    expect(a.calls).toHaveLength(1);
    a.controller.stop();
    reloaded.controller.stop();
  });
  it('a tab still restoring its session at boot honors a cross-tab sign-out (#9746)', async () => {
    let respond!: (response: Response) => void;
    const reply = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    const net = fakeFetch(() => reply);
    const channel: ChannelLike = { onmessage: null, postMessage() {}, close() {} };
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      openChannel: () => channel,
    });
    try {
      const boot = controller.start();
      expect(net.calls).toHaveLength(1);
      expect(controller.getState().restoring).toBe(true);
      channel.onmessage?.({ data: { type: 'logout' } });
      respond(ok(session('late')));
      await boot;
      expect(controller.getState()).toMatchObject({ session: null, restoring: false });
    } finally {
      controller.stop();
    }
  });
  it('logout in one tab also signs out a tab whose boot refresh is still in flight (#9746)', async () => {
    const open = bus();
    const a = tab(open, () => ok(session('a')));
    let release!: (response: Response) => void;
    const reply = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const b = createSessionController({
      refresher: createSessionRefresher({ fetch: fakeFetch(() => reply).fetcher, locks: null, retryDelayMs: 0 }),
      openChannel: open,
    });
    try {
      await a.controller.start();
      const boot = b.start();
      await a.controller.logout();
      release(ok(session('b')));
      await boot;
      expect(b.getState()).toMatchObject({ session: null, restoring: false });
    } finally {
      a.controller.stop();
      b.stop();
    }
  });
  it('does not broadcast a refresh token, and closes its channel on stop', async () => {
    const posted: unknown[] = [];
    let closed = false;
    const spy: ChannelLike = { onmessage: null, postMessage: (m) => void posted.push(m), close: () => void (closed = true) };
    const a = tab(
      () => spy,
      (n) => ok({ ...session('a' + n, 60_000), refreshToken: SECRET }),
    );
    await a.controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    await a.controller.logout();
    expect(posted.map((m) => (m as { type: string }).type)).toEqual(['session', 'session', 'logout']);
    expect(JSON.stringify(posted)).not.toContain(SECRET);
    a.controller.stop();
    expect(closed).toBe(true);
  });
});

describe('logout that the server did not confirm', () => {
  it('can be asked again, and reports the failure', async () => {
    const logout = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'unreachable', message: 'down' })
      .mockResolvedValueOnce({ ok: true, data: { ok: true } });
    const net = fakeFetch(() => ok(session('a')));
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      logout,
      openChannel: () => null,
    });
    await controller.start();
    expect((await controller.logout()).ok).toBe(false);
    expect(controller.getState().session).toBeNull();
    expect((await controller.retryLogout()).ok).toBe(true);
    expect(logout).toHaveBeenCalledTimes(2);
    controller.stop();
  });
});

describe('a refresh cookie another account now holds (#9745)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const OTHER = '22222222-2222-4222-8222-222222222222';

  it('a timer refresh cannot replace the signed-in identity: the tab signs out and tells no other tab', async () => {
    const net = fakeFetch((_call, n) => ok(n === 1 ? session('original', 60_000) : { ...session('other-account'), userId: OTHER }));
    const posted: unknown[] = [];
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      logout: vi.fn(async () => ({ ok: true as const, data: { ok: true as const } })),
      openChannel: () => ({ onmessage: null, postMessage: (m) => void posted.push(m), close: () => undefined }),
    });
    await controller.start();
    expect(controller.getState().session?.userId).toBe(USER);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(net.calls).toHaveLength(2);
    expect(controller.getState()).toMatchObject({ session: null, restoring: false, restoreFailed: false });
    expect(JSON.stringify(posted)).not.toContain('other-account');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(net.calls).toHaveLength(2);
    controller.stop();
  });
});

describe('acting as a sub-account in this tab (auth.subAccountSession)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const SUB = '33333333-3333-4333-8333-333333333333';
  const OTHER_USER = '22222222-2222-4222-8222-222222222222';
  const subSession = (token: string, expiresInMs = 900_000) => ({
    ...session(token, expiresInMs),
    subAccountId: SUB,
    subAccountLabel: 'desk',
  });
  type Choice = { userId: string; subAccountId: string } | null;
  const asked = (main: { accessToken: string }) => ({ ok: true as const, data: subSession(`sub-of-${main.accessToken}`) });
  const refused = { ok: false as const, reason: 'forbidden' as const, message: 'revoked', code: 'auth.sub_account_revoked' };
  function build(
    answer: (n: number) => Response,
    enter: (main: { accessToken: string }, id: string) => Promise<unknown> = async (main) => asked(main),
    tab: { value: Choice } = { value: null },
  ) {
    const net = fakeFetch((_call, n) => answer(n));
    const posted: unknown[] = [];
    let deliver: (data: unknown) => void = () => undefined;
    const ask = vi.fn(enter);
    const controller = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: null, retryDelayMs: 0 }),
      logout: vi.fn(async () => ({ ok: true as const, data: { ok: true as const } })),
      openChannel: () => {
        const channel: ChannelLike = { onmessage: null, postMessage: (m) => void posted.push(m), close: () => undefined };
        deliver = (data) => channel.onmessage?.({ data });
        return channel;
      },
      enterSubAccount: ask as never,
      tabMemory: { read: () => tab.value, write: (choice) => void (tab.value = choice) },
    });
    return { ...net, controller, ask, posted, tab, deliver: (data: unknown) => deliver(data) };
  }
  const SILENT = 900_000 - 30_000 + 1_000;

  it('enters from the main account with its token, and never shares the sub-account token with other tabs', async () => {
    const { controller, ask, posted, tab } = build(() => ok(session('main')));
    await controller.start();
    const result = await controller.enterSubAccount(SUB);
    expect(result.ok).toBe(true);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'main' }), SUB);
    expect(controller.getState().session).toMatchObject({ accessToken: 'sub-of-main', subAccountId: SUB, subAccountLabel: 'desk' });
    expect(tab.value).toEqual({ userId: USER, subAccountId: SUB });
    expect(JSON.stringify(posted)).not.toContain('sub-of-');
    controller.stop();
  });

  it('a refusal after a refresh returns to the main account and says so, in one change', async () => {
    let n = 0;
    const { controller } = build(
      (k) => ok(session('main' + k, 60_000)),
      async (main) => (++n === 1 ? asked(main) : refused),
    );
    await controller.start();
    await controller.enterSubAccount(SUB);
    const seen: unknown[] = [];
    controller.subscribe(() => seen.push({ ...controller.getState() }));
    await vi.advanceTimersByTimeAsync(SILENT);
    expect(controller.getState()).toMatchObject({ session: { accessToken: 'main2' }, notice: 'subaccount_ended' });
    expect(controller.getState().session?.subAccountId).toBeUndefined();
    expect(seen.filter((s) => (s as { session: { subAccountId?: string } }).session?.subAccountId === undefined)).toEqual([
      expect.objectContaining({ notice: 'subaccount_ended' }),
    ]);
    controller.stop();
  });

  it('a silent refresh answered for another account signs the sub-account tab out, asking nothing on it (#9745)', async () => {
    const { controller, ask, posted, tab } = build((n) =>
      ok(n === 1 ? session('main1', 60_000) : { ...session('other-account'), userId: OTHER_USER }),
    );
    await controller.start();
    await controller.enterSubAccount(SUB);
    await vi.advanceTimersByTimeAsync(SILENT);
    expect(controller.getState()).toMatchObject({ session: null, restoring: false, restoreFailed: false });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(tab.value).toBeNull();
    expect(JSON.stringify(posted)).not.toContain('other-account');
    controller.stop();
  });
});

describe('a tab whose token another tab replaced (#13272)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function bus() {
    const open = new Set<ChannelLike>();
    return () => {
      const channel: ChannelLike = {
        onmessage: null,
        postMessage(message) {
          for (const other of open) if (other !== channel) other.onmessage?.({ data: message });
        },
        close() {
          open.delete(channel);
        },
      };
      open.add(channel);
      return channel;
    };
  }
  function random(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const POLL_MS = 300;
  function browser(seed: number) {
    const rnd = random(seed);
    const latency = () => 20 + Math.floor(rnd() * 400);
    const server = { gen: 1, refresh: 'r1', previous: '', rotatedAt: Number.NEGATIVE_INFINITY, live: 't1', ended: false };
    const jar = { cookie: 'r1' };
    const locks = fakeLocks().manager;
    const open = bus();
    let refreshes = 0;
    function tab() {
      const page = { alive: true };
      const fetcher = (async () => {
        refreshes += 1;
        const trip = latency();
        await sleep(trip / 2);
        if (!page.alive) throw new Error('unloaded');
        let reply: Response;
        if (server.ended) reply = refusal(401, 'auth.session_invalid');
        else if (jar.cookie === server.refresh) {
          server.gen += 1;
          server.previous = server.refresh;
          server.refresh = 'r' + server.gen;
          server.rotatedAt = nowMs();
          server.live = 't' + server.gen;
          reply = ok(session(server.live));
        } else if (jar.cookie === server.previous && nowMs() - server.rotatedAt <= 10_000) reply = ok(session(server.live));
        else reply = refusal(401, 'auth.session_reused');
        const cookie = reply.ok ? server.refresh : jar.cookie;
        await sleep(trip / 2);
        if (!page.alive) throw new Error('unloaded');
        jar.cookie = cookie;
        return reply;
      }) as typeof fetch;
      const controller = createSessionController({
        refresher: createSessionRefresher({ fetch: fetcher, locks, retryDelayMs: 0 }),
        logout: async () => ({ ok: true as const, data: { ok: true as const } }),
        openChannel: open,
        tabMemory: { read: () => null, write: () => undefined },
      });
      return { controller, page, unload: () => ((page.alive = false), controller.stop()) };
    }
    function poll(at: ReturnType<typeof tab>) {
      const tick = async () => {
        while (at.page.alive) {
          const token = at.controller.getState().session?.accessToken;
          if (token) {
            const trip = latency();
            void (async () => {
              await sleep(trip / 2);
              const refused = server.ended || token !== server.live;
              await sleep(trip / 2);
              if (refused && at.page.alive) at.controller.unauthorized(token);
            })();
          }
          await sleep(POLL_MS);
        }
      };
      void tick();
    }
    return { rnd, server, tab, poll, refreshes: () => refreshes };
  }

  it('the desk polling in one tab stays signed in while the other tab reloads 30 times, some cut off mid-refresh', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const world = browser(seed);
      const desk = world.tab();
      void desk.controller.start();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(desk.controller.getState().session?.accessToken).toBe('t2');
      let signedOut = 0;
      desk.controller.subscribe(() => {
        if (!desk.controller.getState().session) signedOut += 1;
      });
      world.poll(desk);
      let other = world.tab();
      void other.controller.start();
      for (let reload = 0; reload < 30; reload += 1) {
        await vi.advanceTimersByTimeAsync(world.rnd() < 0.2 ? Math.floor(world.rnd() * 200) : 1_000 + Math.floor(world.rnd() * 5_000));
        other.unload();
        other = world.tab();
        void other.controller.start();
      }
      await vi.advanceTimersByTimeAsync(15_000);
      expect({ seed, signedOut }).toEqual({ seed, signedOut: 0 });
      expect(desk.controller.getState().session?.accessToken).toBe(world.server.live);
      expect(world.refreshes()).toBeLessThan(31 * 2 + 20);
      other.unload();
      desk.unload();
    }
  });

  it('a sign-in the server ended still signs the tab out: the cookie is refused (sign out everywhere, freeze)', async () => {
    const world = browser(11);
    const desk = world.tab();
    void desk.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    world.server.ended = true;
    desk.controller.unauthorized(desk.controller.getState().session!.accessToken);
    expect(desk.controller.getState().session).not.toBeNull();
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.controller.getState()).toMatchObject({ session: null, notice: null });
    desk.unload();
  });

  it('a token the cookie just gave, refused again with no newer one from any tab, signs out at once', async () => {
    const world = browser(12);
    const desk = world.tab();
    void desk.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const first = desk.controller.getState().session!.accessToken;
    await vi.advanceTimersByTimeAsync(5_000);
    desk.controller.unauthorized(first);
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    const second = desk.controller.getState().session?.accessToken;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    const asked = world.refreshes();
    desk.controller.unauthorized(second);
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.controller.getState().session).toBeNull();
    expect(world.refreshes()).toBe(asked);
    desk.unload();
  });

  // Catches: an access token's expiry is whole seconds, so another tab's word tying it was dropped and the desk signed out.
  it('a token another tab got in the same second as the one the cookie just gave, its expiry equal to the second, is taken, not signed out', async () => {
    const tied = new Date(Math.ceil((nowMs() + 900_000) / 1_000) * 1_000).toISOString();
    const net = fakeFetch((_call, n) => ok(n === 1 ? session('t1') : { userId: USER, accessToken: 't2', expiresAt: tied }));
    const channel: ChannelLike = { onmessage: null, postMessage() {}, close() {} };
    const desk = createSessionController({
      refresher: createSessionRefresher({ fetch: net.fetcher, locks: fakeLocks().manager, retryDelayMs: 0 }),
      openChannel: () => channel,
      tabMemory: { read: () => null, write: () => undefined },
    });
    void desk.start();
    await vi.advanceTimersByTimeAsync(1_000);
    desk.unauthorized('t1');
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.getState().session?.accessToken).toBe('t2');
    channel.onmessage?.({ data: { type: 'session', session: { userId: USER, accessToken: 't3', expiresAt: tied } } });
    expect(desk.getState().session?.accessToken).toBe('t2');
    const answer = desk.unauthorized('t2');
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.getState().session?.accessToken).toBe('t3');
    expect(await answer).toBe('t3');
    expect(net.calls).toHaveLength(2);
    desk.stop();
  });
});
