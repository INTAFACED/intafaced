import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sleep } from '@intafaced/contracts/sleep';
import { createSessionController, createSessionRefresher, type ChannelLike, type LockManagerLike } from './session-restore';

const WORD_AND_REFRESH_MS = 2_000;
const USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'rt-secret-that-must-never-reach-the-page';
type Call = { url: string; init: RequestInit };

const session = (token: string, expiresInMs = 900_000) => ({
  userId: USER,
  accessToken: token,
  expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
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

  it('a tab that slept past its token refreshes on the 401 instead of signing out; a refused refresh still signs out', async () => {
    const slept = build((_call, n) => ok(session('t' + n, 60_000)));
    await slept.controller.start();
    vi.setSystemTime(Date.now() + 30 * 60_000);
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
    vi.setSystemTime(Date.now() + 60_000);
    offline.controller.unauthorized('t1');
    expect(offline.controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(offline.calls).toHaveLength(4);
    expect(offline.controller.getState().session?.accessToken).toBe('t4');
    offline.controller.stop();

    const ended = build((_call, n) => (n === 1 ? ok(session('t1', 60_000)) : refusal(401, 'auth.session_invalid')));
    await ended.controller.start();
    vi.setSystemTime(Date.now() + 30 * 60_000);
    ended.controller.unauthorized('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(ended.controller.getState().session).toBeNull();
    ended.controller.stop();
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
  it('a definite refusal at boot (old identity answers 400) is signed out, not an outage, and is not retried', async () => {
    const { controller, calls } = build(() => refusal(400, 'BAD_REQUEST'));
    await controller.start();
    expect(controller.getState()).toEqual({ session: null, restoring: false, restoreFailed: false, notice: null });
    expect(calls).toHaveLength(1);
    controller.stop();
  });
  it('a definite refusal mid-session keeps the session and backs off, like an outage', async () => {
    const { controller, calls } = build((n) =>
      n === 1 ? ok(session('t1', 60_000)) : n <= 3 ? refusal(400, 'BAD_REQUEST') : ok(session('t4', 900_000)),
    );
    await controller.start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(calls).toHaveLength(2);
    expect(controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(5_500);
    expect(calls).toHaveLength(3);
    expect(controller.getState().session?.accessToken).toBe('t1');
    await vi.advanceTimersByTimeAsync(10_500);
    expect(controller.getState().session?.accessToken).toBe('t4');
    controller.stop();
  });
  it('a boot outage asks again on its own with growing pauses, keeping Retry on screen, and restores when identity answers', async () => {
    const { controller, calls } = build((n) => (n <= 4 ? new Response('', { status: 503 }) : ok(session('back'))));
    await controller.start();
    expect(calls).toHaveLength(2);
    expect(controller.getState()).toEqual({ session: null, restoring: false, restoreFailed: true, notice: null });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(4);
    expect(controller.getState()).toEqual({ session: null, restoring: false, restoreFailed: true, notice: null });
    await vi.advanceTimersByTimeAsync(9_800);
    expect(calls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toHaveLength(5);
    expect(controller.getState()).toMatchObject({ session: { accessToken: 'back' }, restoring: false, restoreFailed: false });
    controller.stop();
  });
  it('a stopped controller, or one signed in meanwhile, asks no more after a boot outage', async () => {
    const stopped = build(() => new Response('', { status: 503 }));
    await stopped.controller.start();
    stopped.controller.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(stopped.calls).toHaveLength(2);

    const signedIn = build(() => new Response('', { status: 503 }));
    await signedIn.controller.start();
    signedIn.controller.commit(session('from-sign-in', 900_000));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(signedIn.calls).toHaveLength(2);
    expect(signedIn.controller.getState().session?.accessToken).toBe('from-sign-in');
    signedIn.controller.stop();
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
  const lost = { ok: false as const, reason: 'unreachable' as const, message: 'offline' };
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




  it('a silent refresh while Use is pending asks again on the new main token, and the tab enters the sub-account', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { controller, ask, calls, tab } = build(
      (n) => ok(session('main' + n, 60_000)),
      async (main) => {
        if (main.accessToken === 'main1') await pending;
        return asked(main);
      },
    );
    try {
      await controller.start();
      await vi.advanceTimersByTimeAsync(29_000);
      const switching = controller.enterSubAccount(SUB);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(calls).toHaveLength(2);
      release();
      const result = await switching;
      expect(result.ok).toBe(true);
      expect(ask.mock.calls.map(([main]) => main.accessToken)).toEqual(['main1', 'main2']);
      expect(controller.getState().session).toMatchObject({ accessToken: 'sub-of-main2', subAccountId: SUB });
      expect(tab.value).toEqual({ userId: USER, subAccountId: SUB });
    } finally {
      controller.stop();
    }
  });

  it('a silent refresh for another user while Use is pending signs the tab out, drops the switch, and the next Use is not refused', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { controller, ask, tab } = build(
      (n) => ok(n === 1 ? session('main1', 60_000) : { ...session('other' + n, 60_000), userId: OTHER_USER }),
      async (main) => {
        if (main.accessToken === 'main1') await pending;
        const answer = asked(main);
        return main.accessToken === 'main1' ? answer : { ...answer, data: { ...answer.data, userId: OTHER_USER } };
      },
    );
    try {
      await controller.start();
      await vi.advanceTimersByTimeAsync(29_000);
      const switching = controller.enterSubAccount(SUB);
      await vi.advanceTimersByTimeAsync(2_000);
      release();
      const result = await switching;
      expect(result.ok).toBe(false);
      expect(ask.mock.calls.map(([main]) => main.accessToken)).toEqual(['main1']);
      expect(controller.getState()).toMatchObject({ session: null, restoring: false, restoreFailed: false });
      expect(tab.value).toBeNull();
      controller.commit({ ...session('other-signed-in', 60_000), userId: OTHER_USER });
      const again = await controller.enterSubAccount(SUB);
      expect(again.ok).toBe(true);
      expect(ask.mock.calls.at(-1)?.[0].accessToken).toBe('other-signed-in');
      expect(controller.getState().session).toMatchObject({ subAccountId: SUB, userId: OTHER_USER });
      expect(tab.value).toEqual({ userId: OTHER_USER, subAccountId: SUB });
    } finally {
      controller.stop();
    }
  });

  it('a silent refresh keeps acting as the sub-account on the rotated token; other tabs get the main token only', async () => {
    const { controller, posted } = build((n) => ok(session('main' + n, 60_000)));
    await controller.start();
    await controller.enterSubAccount(SUB);
    await vi.advanceTimersByTimeAsync(SILENT);
    expect(controller.getState().session).toMatchObject({ accessToken: 'sub-of-main2', subAccountId: SUB });
    expect(controller.getState().subAccountWaiting).toBeUndefined();
    expect(posted).toEqual([
      { type: 'session', session: expect.objectContaining({ accessToken: 'main1' }) },
      { type: 'session', session: expect.objectContaining({ accessToken: 'main2' }) },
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


  it('a 401 on the sub-account token asks again instead of signing out; on the main account identity’s refusal signs out', async () => {
    const { controller, ask, calls } = build(
      (n) => (n === 4 ? refusal(401, 'auth.session_invalid') : ok(session('main' + n))),
      async (main) =>
        main.accessToken === 'main1' && ask.mock.calls.length > 1 ? { ok: false, reason: 'unauthorized', message: 'rotated' } : asked(main),
    );
    await controller.start();
    await controller.enterSubAccount(SUB);
    controller.unauthorized('sub-of-main1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(controller.getState().session).toMatchObject({ accessToken: 'sub-of-main2', subAccountId: SUB });
    await controller.leaveSubAccount();
    controller.unauthorized('main3');
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(calls).toHaveLength(4);
    expect(controller.getState().session).toBeNull();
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
          server.rotatedAt = Date.now();
          server.live = 't' + server.gen;
          reply = ok(session(server.live));
        } else if (jar.cookie === server.previous && Date.now() - server.rotatedAt <= 10_000) reply = ok(session(server.live));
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
    const tied = new Date(Math.ceil((Date.now() + 900_000) / 1_000) * 1_000).toISOString();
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

  it('takes the token another tab shares instead of asking the cookie, once that tab’s refresh is done', async () => {
    const world = browser(13);
    const desk = world.tab();
    void desk.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const before = world.refreshes();
    const old = desk.controller.getState().session!.accessToken;
    const other = world.tab();
    void other.controller.start();
    await vi.advanceTimersByTimeAsync(220);
    const answer = desk.controller.unauthorized(old);
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.controller.getState().session?.accessToken).toBe(world.server.live);
    expect(world.refreshes()).toBe(before + 1);
    expect(await answer).toBe(world.server.live);
    other.unload();
    desk.unload();
  });

  it('answers a read refused on a token another tab already replaced with the token that replaced it, and nothing else', async () => {
    const world = browser(14);
    const desk = world.tab();
    void desk.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const old = desk.controller.getState().session!.accessToken;
    const other = world.tab();
    void other.controller.start();
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.controller.getState().session?.accessToken).toBe(world.server.live);
    const asked = world.refreshes();
    expect(await desk.controller.unauthorized(old)).toBe(world.server.live);
    expect(await desk.controller.unauthorized('t-of-no-rotation-here')).toBeUndefined();
    expect(world.refreshes()).toBe(asked);
    expect(desk.controller.getState().session?.accessToken).toBe(world.server.live);
    other.unload();
    desk.unload();
  });

  it('answers nothing to a read refused on a sign-in the server ended', async () => {
    const world = browser(15);
    const desk = world.tab();
    void desk.controller.start();
    await vi.advanceTimersByTimeAsync(1_000);
    world.server.ended = true;
    const answer = desk.controller.unauthorized(desk.controller.getState().session!.accessToken);
    await vi.advanceTimersByTimeAsync(WORD_AND_REFRESH_MS);
    expect(desk.controller.getState().session).toBeNull();
    expect(await answer).toBeUndefined();
    desk.unload();
  });
});
