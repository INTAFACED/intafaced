// @vitest-environment happy-dom
import { roomWords } from './orders/words';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../shared/api';
import { accountChanged, accountHeard } from '../../shared/account-stands';
import { inTime, soon } from '../../shared/test-clock.testkit';
import { approveAgent, approveFee, endAgent } from '../../features/trade/venue/approvals.testkit';
import { heldKey } from '../../features/protocol/plain';
import { askedNext, createAccess, mayCancelAway, type Access } from './access';

const OWNER = '0x00000000000000000000000000000000000000aa';
const BUILDER = '0x00000000000000000000000000000000000000bb';
const OTHER = '0x00000000000000000000000000000000000000cc';

// The page asks the other tabs for 750 ms and looks again after 700, and nobody has to sit through that.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
/** What is waited for is there within a few milliseconds: look again sooner than every 50. */
const QUICK = { interval: 5 };

/** An exchange that answers everything at once, except what the test holds back: whether this tab may trade. */
function stand(
  stops: Record<string, unknown> | Promise<never> = {},
  elsewhere: readonly unknown[] = [],
  kept: { mode: string } = { mode: 'standard' },
  /** With a fee to agree to. What stands in it is what our service gives the wallet to sign instead of what was asked for. */
  wrong?: { start?: unknown; end?: unknown; fee?: unknown },
  /** So many times our service gives no answer when it is asked what the wallet is to sign for trading. */
  silent = 0,
  /** What our service says about a freeze, and whether the exchange takes a close from the wallet itself. */
  freeze: {
    frozen?: (ask: boolean | 'anew') => boolean | null;
    ownerSignsCloses?: boolean;
    serviceSignsCloses?: boolean;
    startSays?: string;
  } = {},
  /** The device our service says will make room. */
  replaces: unknown = null,
) {
  const asked: string[] = [];
  const ended: unknown[] = [];
  const closers: unknown[] = [];
  const changes: { kind: string; mode: string }[] = [];
  const waiting: { answer: (allowed: boolean) => void }[] = [];
  let agent = '';
  const said = (path: string, body: unknown): unknown => {
    asked.push(path);
    if (path === '/venue/status')
      return {
        enabled: true,
        available: true,
        chainId: 1,
        tradesSignedBy: 'session_key',
        ownerSignsCloses: freeze.ownerSignsCloses ?? true,
        serviceSignsCloses: freeze.serviceSignsCloses ?? false,
        venue: { id: 'TEST' },
        test: true,
        builder: wrong ? { address: BUILDER, feeBps: '0.5' } : null,
      };
    if (path === '/venue/session')
      return new Promise((go) => {
        const answer = (allowed: boolean) => {
          const current = { sessionId: 's1', actionKey: 'k1', agentAddress: agent, validUntil: null, state: 'live' };
          go({ venueId: 'TEST', owner: OWNER, current: allowed ? current : null, elsewhere, next: { replaces }, asOf: '' });
        };
        waiting.push({ answer });
      });
    if (path === '/venue/session/start') {
      const toClose = (body as { toClose?: boolean }).toClose === true;
      if (toClose) closers.push(body);
      agent = toClose
        ? OTHER
        : (JSON.stringify(body)
            .match(/0x[0-9a-f]{40}/gi)
            ?.find((one) => one !== OWNER) ?? '');
      const closes = toClose ? { agentAddress: OTHER, closesUntil: new Date(Date.now() + 300_000).toISOString() } : {};
      const typedData = wrong?.start ?? approveAgent(agent);
      const signer = { role: 'owner', address: OWNER };
      const prepared = { venueId: 'TEST', signer, nonce: '1', venueClientOrderId: null, typedData, digest: `0x${'1'.repeat(64)}` };
      return { actionKey: 'k1', reused: false, signed: false, lastOutcome: null, sessionId: 's1', ...closes, prepared };
    }
    if (path === '/venue/account-mode') return { value: { mode: kept.mode }, asOf: '' };
    if (path === '/venue/prepare') {
      const { intent, actionKey } = body as { intent: { kind: string; mode: string; changeKey: string }; actionKey?: string };
      changes.push(intent);
      return {
        actionKey: intent.changeKey ?? actionKey,
        reused: false,
        signed: false,
        lastOutcome: null,
        prepared: {
          venueId: 'TEST',
          signer: { role: 'owner', address: OWNER },
          nonce: '2',
          venueClientOrderId: null,
          typedData:
            intent.kind === 'approve_builder_fee'
              ? (wrong?.fee ?? approveFee(BUILDER, '0.005%'))
              : { domain: { name: 'INTAFACED Practice' }, types: {}, primaryType: 'UserSetAbstraction', message: {} },
          digest: `0x${'2'.repeat(64)}`,
        },
      };
    }
    if (path.includes('submit')) {
      kept.mode = changes.at(-1)?.mode ?? kept.mode;
      return { outcome: { definite: true, accepted: true, order: null } };
    }
    if (path === '/venue/session/end') {
      ended.push(body);
      if (!wrong) return null;
      const signer = { role: 'owner', address: OWNER };
      const typedData = wrong.end ?? endAgent();
      const prepared = { venueId: 'TEST', signer, nonce: '3', venueClientOrderId: null, typedData, digest: `0x${'3'.repeat(64)}` };
      return { actionKey: 'end', reused: false, signed: false, lastOutcome: null, prepared };
    }
    return stops instanceof Promise ? stops : { approved: true, ...stops };
  };
  const api: ApiClient = {
    ...createApiClient(),
    rest: async <T>(path: string, _schema: unknown, opts: { body?: unknown } = {}) => {
      if (path === '/venue/session/start' && freeze.startSays)
        return { ok: false, reason: 'error', code: freeze.startSays, message: 'TEST: no', status: 423 };
      if (path === '/venue/session/start' && silent > 0) {
        silent -= 1;
        asked.push(path);
        return { ok: false, reason: 'uncertain', message: 'TEST: nobody could say', status: 503 };
      }
      return { ok: true, data: (await said(path, opts.body)) as T };
    },
    /** What a wallet signs to be connected for trading. */
    call: async () => ({ ok: true, data: { challenge: 'TEST', message: 'TEST: connect' } }) as never,
  };
  const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0x1' as const }));
  const watch = () => () => {};
  let user: string | null = 'TEST person';
  const watchers = new Set<() => void>();
  const person = {
    userId: () => user,
    api: () => api,
    ...(freeze.frozen ? { frozen: async (ask: boolean | 'anew') => freeze.frozen!(ask) } : {}),
    watch(change: () => void) {
      watchers.add(change);
      return () => void watchers.delete(change);
    },
  };
  const signedIn = (yes: boolean) => {
    user = yes ? 'TEST person' : null;
    for (const change of watchers) change();
  };
  const wallet = { open: OWNER };
  const access = createAccess(person, { address: () => wallet.open, sign, watch });
  const missing = () => {
    const now = access.now.read();
    return 'value' in now ? now.value.missing.map((one) => one.what) : null;
  };
  return { access, sign, closers, waiting, missing, asked, ended, changes, kept, signedIn, wallet };
}

// Catches: a permission that nobody could read, taken for one that was given (#17515).
it('knows whether INTAFACED may cancel for somebody who is away only once the exchange said so', () => {
  const read = (over: Partial<Access>) => mayCancelAway({ is: 'known', value: { missing: [], unread: [], ...over }, at: 0 });
  expect(read({})).toBe(true);
  expect(read({ missing: [{ what: 'stops', words: '' }] })).toBe(false);
  expect(read({ unread: ['stops'] })).toBeNull();
  expect(read({ unread: ['fee'], missing: [{ what: 'trading', words: '' }] })).toBe(true);
  expect(mayCancelAway({ is: 'loading' })).toBeNull();
});

describe('a permission that was just given', () => {
  // Catches: "Allow trading" back after the wallet signed, so that a second press signs again and replaces the session (#17263);
  // only the order of the answers does it, which no type sees and a browser walk meets only on a slow page.
  it.each([
    ['is not answered yet', null],
    ['is answered late, from before the exchange showed it', false],
  ])('is not asked for again when a look that began meanwhile %s', async (_, late) => {
    const { access, sign, waiting, missing } = stand();
    const first = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
    waiting[0]!.answer(false);
    await inTime(first);
    expect(missing()).toEqual(['trading']);

    const pressed = access.allow('trading');
    await vi.waitFor(() => expect(waiting).toHaveLength(2), QUICK);
    const look = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(3), QUICK);
    waiting[1]!.answer(true);
    expect(await inTime(pressed)).toBeNull();
    expect(missing()).toEqual([]);

    if (late === null) return;
    waiting[2]!.answer(late);
    await inTime(look);
    expect(missing()).toEqual([]);
    expect(access.acting().session()?.live).toBeTruthy();
    expect(sign).toHaveBeenCalledTimes(1);
  });

  // Catches: a session that ended still shown as allowed, if a yes were kept against every later question.
  it('is asked for again once a later look says that it ended', async () => {
    const { access, waiting, missing } = stand();
    const answerNext = async (count: number, allowed: boolean) => {
      await vi.waitFor(() => expect(waiting).toHaveLength(count), QUICK);
      waiting[count - 1]!.answer(allowed);
    };
    await inTime(Promise.all([access.look(), answerNext(1, false)]));
    await inTime(Promise.all([access.allow('trading'), answerNext(2, true)]));
    expect(missing()).toEqual([]);
    await inTime(Promise.all([access.look(), answerNext(3, false)]));
    expect(missing()).toEqual(['trading']);
  });
});

describe('the key this tab signs orders with', () => {
  /** Trading is allowed, and the key is here. */
  const trading = async () => {
    const one = stand({}, [], undefined, {});
    const answerNext = async (count: number, allowed: boolean) => {
      await vi.waitFor(() => expect(one.waiting).toHaveLength(count), QUICK);
      one.waiting[count - 1]!.answer(allowed);
    };
    await inTime(Promise.all([one.access.look(), answerNext(1, false)]));
    await inTime(Promise.all([one.access.allow('trading'), answerNext(2, true)]));
    expect(heldKey('TEST person')).not.toBeNull();
    return { ...one, answerNext };
  };

  // Catches: a key that the exchange still takes, left in the page under another wallet.
  it('leaves with its wallet, and one that looks again keeps it', async () => {
    const { access, answerNext, wallet } = await trading();
    await inTime(Promise.all([access.look(), answerNext(3, true)]));
    expect(heldKey('TEST person')).not.toBeNull();
    wallet.open = OTHER;
    await inTime(Promise.all([access.look(), answerNext(4, false)]));
    expect(heldKey('TEST person')).toBeNull();
  });

  it('leaves when its permission is taken back, before the exchange has confirmed that', async () => {
    const { access, answerNext } = await trading();
    void access.end('trading');
    await answerNext(3, true);
    expect(heldKey('TEST person')).toBeNull();
  });
});

// Catches: "The gateway did not confirm an outcome. Check the original request" to somebody who only pressed "Allow trading", while our service
// began anew and nothing was signed or sent (the beta, 26 Dec 2026).
describe('trading that our service gives no answer about', () => {
  const press = async (silent: number) => {
    vi.useFakeTimers();
    try {
      const one = stand({}, [], undefined, undefined, silent);
      const look = one.access.look();
      await vi.advanceTimersByTimeAsync(0);
      one.waiting[0]!.answer(false);
      await look;
      one.asked.length = 0;
      let said: unknown = 'nothing yet';
      void one.access.allow('trading').then((answer) => (said = answer));
      await vi.advanceTimersByTimeAsync(20_000);
      one.waiting[1]?.answer(true);
      await vi.advanceTimersByTimeAsync(20_000);
      return { ...one, said, starts: one.asked.filter((path) => path === '/venue/session/start').length };
    } finally {
      vi.useRealTimers();
    }
  };

  it('is asked for again by itself, and the wallet signs once', async () => {
    const { said, starts, sign, missing } = await press(2);
    expect(said).toBeNull();
    expect(starts).toBe(3);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(missing()).toEqual([]);
  });

  it('ends by saying that nothing was sent, and the wallet is never asked', async () => {
    const { said, starts, sign, asked } = await press(99);
    expect(said).toMatchObject({ words: expect.stringContaining('nothing was sent. Try again') });
    expect(starts).toBe(4);
    expect(sign).not.toHaveBeenCalled();
    expect(asked.filter((path) => path.includes('submit'))).toEqual([]);
  });
});

// Catches: "The exchange did not take it." to somebody who said no in MetaMask to connecting it for trading, where nothing had gone to the exchange.
it('says that the wallet turned it down when the no was to connecting it for trading', async () => {
  const { access, sign, waiting, asked } = stand({}, [], undefined, undefined, 0, { startSays: 'trade.wallet_connection_none' });
  const look = access.look();
  await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
  waiting[0]!.answer(false);
  await inTime(look);
  sign.mockResolvedValueOnce({ status: 'rejected' } as never);
  expect(await inTime(access.allow('trading'))).toEqual({
    refused: 'next.wallet_rejected',
    words: 'Rejected in your wallet.',
  });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(asked.filter((path) => path.includes('submit'))).toEqual([]);
});

// Catches: a wallet that signs whatever our service hands it, so that a wrong answer lets somebody else trade or takes a higher fee.
describe('what the wallet is asked to allow', () => {
  const open = async (wrong: Parameters<typeof stand>[3], allowed: boolean) => {
    const one = stand({}, [], undefined, wrong);
    const look = one.access.look();
    await vi.waitFor(() => expect(one.waiting).toHaveLength(1), QUICK);
    one.waiting[0]!.answer(allowed);
    await inTime(look);
    one.asked.length = 0;
    return one;
  };
  const nothingSent = ({ sign, asked }: ReturnType<typeof stand>) => {
    expect(sign).not.toHaveBeenCalled();
    expect(asked.filter((path) => path.includes('submit'))).toEqual([]);
  };

  it.each([
    ['trading, for another key', { start: approveAgent(OTHER) }, 'trading'],
    ['our fee, for somebody else', { fee: approveFee(OTHER, '0.005%') }, 'fee'],
    ['our fee, higher than it says', { fee: approveFee(BUILDER, '0.05%') }, 'fee'],
  ] as const)('is never signed when it is something else: %s', async (_, wrong, what) => {
    const one = await open(wrong, false);
    expect(await inTime(one.access.allow(what))).toMatchObject({ refused: 'next.not_what_was_asked' });
    nothingSent(one);
  });

  it('is never signed when taking trading back would allow another key', async () => {
    const one = await open({ end: approveAgent(OTHER) }, true);
    expect(await inTime(one.access.end('trading'))).toMatchObject({ refused: 'next.not_what_was_asked' });
    nothingSent(one);
  });

  it('is signed when it is what was asked for: our fee, and taking trading back', async () => {
    const { access, sign } = await open({}, true);
    void access.allow('fee');
    await vi.waitFor(() => expect(sign).toHaveBeenCalledTimes(1), QUICK);
    void access.end('trading');
    await vi.waitFor(() => expect(sign).toHaveBeenCalledTimes(2), QUICK);
  });
});

describe('a page that was just opened', () => {
  // Catches: something that is reviewed and held before the page knows, and is only then told "Allow trading in this tab first" (#18051);
  // and a close that has to wait until the stops' permission is read as well.
  it('says whether it may trade as soon as that is answered, and not before', async () => {
    const { access, waiting, missing } = stand(new Promise(() => {}));
    const said: unknown[] = [];
    void access.look();
    const asked = access.mayTrade().then((may) => said.push(may));
    await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
    expect(said).toEqual([]);
    waiting[0]!.answer(false);
    await asked;
    expect(said).toEqual([false]);
    expect(missing(), 'the stops are still open').toBeNull();
    expect(await access.mayTrade()).toBe(false);
    expect(waiting, 'known is known: nothing is asked again').toHaveLength(1);
  });
});

describe('taking back what the stops may do', () => {
  // Catches: the permission gone while an exit still stands on it. Nobody could place that stop any more, and the trade runs on without it.
  it.each([
    ['one exit needs it', { activeUses: 0, otherUses: 0, waitingExits: 1 }, 'next.in_use'],
    ['another of their accounts needs it', { activeUses: 0, otherUses: 2, waitingExits: 0 }, 'next.in_use'],
    ['nobody counted the waiting exits', { activeUses: 0, otherUses: 0 }, 'next.uses_unread'],
  ])('is refused, and nothing is signed or sent, when %s', async (_, uses, code) => {
    const { access, sign, waiting, asked } = stand(uses);
    const look = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
    waiting[0]!.answer(false);
    await inTime(look);
    asked.length = 0;
    expect(await inTime(access.end('stops'))).toMatchObject({ refused: code });
    expect(sign).not.toHaveBeenCalled();
    expect(asked.filter((path) => /revoke|submit/.test(path))).toEqual([]);
  });
});

describe('the permissions of the other devices', () => {
  // Catches: the wrong device losing its permission: the one that asks, instead of the lost phone that was named.
  it('are named from the service’s answer, and the end goes out for exactly the one that was meant', async () => {
    const { access, waiting, ended } = stand({}, [{ sessionId: 'phone.2', startedAt: '', validUntil: null, signedIn: false }]);
    const look = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
    waiting[0]!.answer(true);
    await inTime(look);
    const now = access.now.read();
    expect('value' in now && now.value.elsewhere).toEqual([{ session: 'phone.2', until: null, signedIn: false }]);
    await inTime(access.end('trading', 'phone.2'));
    await inTime(access.end('trading'));
    expect(ended).toEqual([{ owner: OWNER, sessionId: 'phone.2' }, { owner: OWNER }]);
  });
});

// Catches: a fourth device that quietly takes the permission of another, or the step that names the wrong one (#21842).
it('names the device that makes room, with when it was last used', async () => {
  const used = '2026-12-29T09:00:00.000Z';
  const replaces = {
    sessionId: 'tablet.1.4',
    startedAt: '2026-12-01T09:00:00.000Z',
    lastUsedAt: used,
    validUntil: null,
    startedIn: 'another_sign_in',
  };
  const { access, waiting } = stand({}, [], undefined, undefined, 0, {}, replaces);
  const look = access.look();
  await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
  waiting[0]!.answer(false);
  await inTime(look);
  const now = access.now.read();
  expect('value' in now && now.value.makesRoom.trading).toEqual({ device: 'tablet.1', used: Date.parse(used) });
  expect(roomWords('Safari on an iPad', Date.parse(used))).toBe(
    ' Every place for a device is taken. Safari on an iPad, last used 29 Dec, has to be allowed again after this.',
  );
  expect(roomWords(null, null)).toBe(
    ' Every place for a device is taken. The one you used longest ago has to be allowed again after this.',
  );
});

// Catches: three browsers that may trade, and a press on Allow stops that ends one of them without a word, or that can only fail.
it.each([
  [
    'the browser that goes',
    { makesRoom: { replaces: { sessionId: 'tablet.1.4', startedAt: '', validUntil: null, startedIn: 'another_sign_in' } } },
    { device: 'tablet.1', used: null },
  ],
  ['nobody, when it is signed out', { makesRoom: { replaces: null } }, null],
  ['that there is no place, when nothing may go', { makesRoom: null, placesFull: true }, 'none'],
])('says for the stops too who makes room: %s', async (_, agent, room) => {
  const { access, waiting } = stand({ approved: false, ...agent });
  const look = access.look();
  await vi.waitFor(() => expect(waiting).toHaveLength(1), QUICK);
  waiting[0]!.answer(true);
  await inTime(look);
  const now = access.now.read();
  expect('value' in now && now.value.makesRoom).toEqual({ trading: null, stops: room });
  expect('value' in now && now.value.missing.some(({ what }) => what === 'stops')).toBe(true);
});

describe('one balance for coins and futures', () => {
  const open = async (mode: string) => {
    const one = stand({}, [], { mode });
    const look = one.access.look();
    await vi.waitFor(() => expect(one.waiting).toHaveLength(1), QUICK);
    one.waiting[0]!.answer(true);
    await inTime(look);
    return one;
  };

  // Catches: two signatures for two presses, and a wallet that is asked although nothing lies apart, which would undo what the person chose.
  it('is signed once, however often it is pressed, and for nothing but dollars that lie apart', async () => {
    const { access, sign, changes, kept } = await open('standard');
    expect(await inTime(Promise.all([access.allow('balance'), access.allow('balance')]))).toEqual([null, null]);
    expect(changes).toMatchObject([{ kind: 'set_account_mode', mode: 'unified' }]);
    expect([sign.mock.calls.length, kept.mode]).toEqual([1, 'unified']);
    expect(await inTime(access.allow('balance'))).toBeNull();
    expect(sign).toHaveBeenCalledTimes(1);

    const chosen = await open('portfolio_margin');
    expect(await inTime(chosen.access.allow('balance'))).toBeNull();
    expect([chosen.sign.mock.calls.length, chosen.kept.mode]).toEqual([0, 'portfolio_margin']);
  });

  it('says that the wallet turned it down, and changes nothing', async () => {
    const { access, sign, changes, kept } = await open('standard');
    sign.mockResolvedValueOnce({ status: 'rejected' } as never);
    expect(await inTime(access.allow('balance'))).toMatchObject({ refused: 'next.wallet_rejected' });
    expect([changes.length, kept.mode]).toEqual([1, 'standard']);
  });
});

describe('sharing venue status and pausing while hidden', () => {
  it('stops while signed out and checks permissions afresh even if the same wallet signs back in before its last answer', async () => {
    vi.useFakeTimers();
    const { access, signedIn, asked, waiting, missing } = stand();
    signedIn(false);
    const stop = access.start();
    try {
      await access.look();
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(12_000);
      expect(asked).toEqual([]);

      signedIn(true);
      await vi.advanceTimersByTimeAsync(0);
      waiting[0]!.answer(false);
      await access.look();
      expect(missing()).toEqual(['trading']);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(waiting).toHaveLength(2);

      signedIn(false);
      expect(access.status()).toBeNull();
      expect(missing()).toBeNull();
      const count = asked.length;
      await vi.advanceTimersByTimeAsync(12_000);
      expect(asked).toHaveLength(count);

      signedIn(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(waiting).toHaveLength(3);
      waiting[1]!.answer(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(missing()).toBeNull();
      waiting[2]!.answer(false);
      await access.look();
      expect(missing()).toEqual(['trading']);

      void access.look();
      signedIn(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(access.status()).toBeNull();
      expect(waiting).toHaveLength(3);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it('reuses a shared status store without firing its own /venue/status call, and pauses 4s polling while hidden', async () => {
    const asked: string[] = [];
    const api: ApiClient = {
      ...createApiClient(),
      rest: async <T>(path: string) => {
        asked.push(path);
        if (path === '/venue/session')
          return { ok: true, data: { venueId: 'TEST', owner: OWNER, current: null, elsewhere: [], asOf: '' } as T };
        return { ok: true, data: { approved: true } as T };
      },
    };
    const statusValue = {
      enabled: true as const,
      available: true as const,
      chainId: 1,
      tradesSignedBy: 'session_key' as const,
      venue: { id: 'TEST', displayName: 'Test', proofLevel: 'simulator' as const },
      test: true,
      builder: null,
    };
    const sharedStatus = {
      read: () => ({ data: { value: statusValue }, failure: null, at: 1 }),
      watch: () => () => {},
    };
    const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0x1' as const }));
    const watch = () => () => {};
    const access = createAccess(
      { userId: () => 'TEST person', api: () => api, watch, status: () => sharedStatus },
      { address: () => OWNER, sign, watch },
    );

    vi.useFakeTimers();
    const prevVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let state: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    try {
      const stop = access.start();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(asked).toEqual([]);

      state = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10);
      expect(asked.filter((p) => p === '/venue/status')).toEqual([]);
      expect(asked.filter((p) => p === '/venue/session')).toHaveLength(1);
      expect(access.status()?.venue.id).toBe('TEST');
      stop();
    } finally {
      if (prevVisibility) Object.defineProperty(document, 'visibilityState', prevVisibility);
      else delete (document as { visibilityState?: unknown }).visibilityState;
      vi.useRealTimers();
    }
  });

  // Catches: staying stuck on a stale 60s unavailable/failed statusRead instead of probing /venue/status directly at 4s to recover fast.
  it('falls back to asking /venue/status directly when the shared status read failed or says unavailable', async () => {
    const asked: string[] = [];
    const available = {
      enabled: true as const,
      available: true as const,
      chainId: 1,
      tradesSignedBy: 'session_key' as const,
      venue: { id: 'TEST', displayName: 'Test', proofLevel: 'simulator' as const },
      test: true,
      builder: null,
    };
    const api: ApiClient = {
      ...createApiClient(),
      rest: async <T>(path: string) => {
        asked.push(path);
        if (path === '/venue/status') return { ok: true, data: available as T };
        if (path === '/venue/session')
          return { ok: true, data: { venueId: 'TEST', owner: OWNER, current: null, elsewhere: [], asOf: '' } as T };
        return { ok: true, data: { approved: true } as T };
      },
    };
    type StatusSnapshot = {
      data: { value: typeof available | { enabled: true; available: false; refusal: { code: string; detail: string } } } | null;
      failure: { ok: false; reason: 'unreachable'; message: string } | null;
      at: number;
    };
    let current: StatusSnapshot = {
      data: { value: { enabled: true, available: false, refusal: { code: 'down', detail: 'Down.' } } },
      failure: null,
      at: 1,
    };
    const sharedStatus = { read: () => current, watch: () => () => {} };
    const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0x1' as const }));
    const watch = () => () => {};
    const access = createAccess(
      { userId: () => 'TEST person', api: () => api, watch, status: () => sharedStatus as never },
      { address: () => OWNER, sign, watch },
    );

    await access.look();
    expect(asked.filter((p) => p === '/venue/status')).toHaveLength(1);
    expect(access.status()?.venue.id).toBe('TEST');

    current = { data: { value: available }, failure: { ok: false, reason: 'unreachable', message: 'Network down' }, at: 1 };
    await access.look();
    expect(asked.filter((p) => p === '/venue/status')).toHaveLength(2);
  });
});

// Catches: the fee of a new copy said from what the account before it had agreed to, or first asked for when a review needs it.
it('knows about our fee before anybody asks, and asks again as soon as another account stands there', async () => {
  const kept: { value: string } = { value: '0.5' },
    { access, asked, waiting } = stand(kept as never, [], undefined, {}),
    fees = () => asked.filter((path) => path === '/venue/builder-fee-approval').length,
    answers = async () => {
      await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0), QUICK);
      for (const one of waiting.splice(0)) one.answer(true);
    };
  accountHeard(OWNER, { account: 'own', asOf: '2026-12-26T00:00:00.000Z' });
  expect(access.feeAgreed(OWNER)).toBeNull();
  const stop = access.start();
  try {
    await vi.waitFor(() => expect(access.feeAgreed(OWNER)).toBe(true), QUICK);
    expect(access.feeAgreed(OTHER)).toBeNull();
    const before = fees();
    kept.value = '0';
    accountChanged(OWNER, 'copy');
    expect(access.feeAgreed(OWNER)).toBeNull();
    // Meanwhile it asks the other tabs for their key: once that question is out, it waits for them by the clock.
    const running = vi.getTimerCount();
    await answers();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(running), QUICK);
    await soon(() => expect(access.feeAgreed(OWNER)).toBe(false));
    expect(fees()).toBe(before + 1);
  } finally {
    stop();
  }
});

// Catches: the text above the button turning into another question about the fee, while the one press that gave both is still on its way.
it('keeps both on the screen until the press that gave both is done, and asks for the half that is missing after it', () => {
  const both = [{ what: 'trading' }, { what: 'fee' }, { what: 'stops' }] as const;
  const fee = [{ what: 'fee' }, { what: 'stops' }] as const;
  expect(askedNext(both, null)).toBe('trading and fee');
  expect(askedNext(both, 'trading and fee')).toBe('trading and fee');
  expect(askedNext(fee, 'trading and fee')).toBe('trading and fee');
  expect(askedNext(fee, null)).toBe('fee');
  expect(askedNext(fee, 'fee')).toBe('fee');
  expect(askedNext([{ what: 'trading' }], 'trading and fee')).toBe('trading');
  expect(askedNext([{ what: 'stops' }], null)).toBeNull();
});

// Catches: somebody in a frozen account who has to open all of it to get out of one trade, and a close that asks the wallet where a key would do.
describe('a close goes with the wallet’s own signature', () => {
  const ready = async (freeze: Parameters<typeof stand>[5]) => {
    const one = stand({}, [], undefined, undefined, 0, freeze);
    const look = one.access.look();
    await vi.waitFor(() => expect(one.waiting).toHaveLength(1), QUICK);
    one.waiting[0]!.answer(false);
    await inTime(look);
    return one.access;
  };
  it.each([
    ['the account is frozen', true, true],
    ['nobody can say whether it is', null, true],
    ['it isn’t frozen, so a key is asked for as ever', false, false],
  ])('when %s', async (_, frozen, does) => {
    const access = await ready({ frozen: () => frozen });
    expect(await access.closesByWallet(true)).toBe(does);
    expect(access.acting().session()?.closesByWallet ?? false).toBe(does);
    expect(access.acting().session()?.freezeUnread ?? false).toBe(frozen === null);
    expect(access.acting().session()?.live).toBeNull();
  });
  it('never with a key at hand and an account that nobody calls frozen, nor on an exchange that takes no such order', async () => {
    expect(await (await ready({ frozen: () => null })).closesByWallet(false)).toBe(false);
    expect(await (await ready({ frozen: () => true, ownerSignsCloses: false })).closesByWallet(true)).toBe(false);
  });
  // Catches: a wallet that is asked again for every market of one press, and a switch that is on for an account that nobody froze.
  it('or with one confirmation for five minutes, where our service signs each close itself', async () => {
    const serves = { ownerSignsCloses: false, serviceSignsCloses: true };
    for (const is of [null, false]) expect(await (await ready({ frozen: () => is, ...serves })).closesByWallet(true)).toBe(false);
    const one = stand({}, [], undefined, undefined, 0, { frozen: () => true, ...serves });
    const look = one.access.look();
    await vi.waitFor(() => expect(one.waiting).toHaveLength(1), QUICK);
    one.waiting[0]!.answer(false);
    await inTime(look);
    expect(await one.access.closesByWallet(true)).toBe(true);
    const { session, closing } = one.access.acting();
    expect(session()).toMatchObject({ closesByWallet: true, serviceCloses: true, live: null });
    const both = Promise.all([closing!(), closing!()]);
    await vi.waitFor(() => expect(one.waiting).toHaveLength(2), QUICK);
    one.waiting[1]!.answer(true);
    expect(await inTime(both)).toEqual([0, 1].map(() => ({ role: 'agent', address: OTHER })));
    expect(one.closers).toEqual([{ owner: OWNER, toClose: true }]);
    expect(one.sign).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 290_000);
    void closing!();
    await vi.waitFor(() => expect(one.sign).toHaveBeenCalledTimes(2), QUICK);
  });
  it('once a trading key was refused for the freeze, whatever was read about it before, until our service says it is open, and not for the next person', async () => {
    let anew: boolean | null = true;
    const frozen = (ask: boolean | 'anew') => (ask === 'anew' ? anew : false);
    const freeze = { frozen, startSays: 'trade.account_frozen_self' };
    const one = stand({}, [], undefined, undefined, 0, freeze);
    const look = one.access.look();
    await vi.waitFor(() => expect(one.waiting).toHaveLength(1), QUICK);
    one.waiting[0]!.answer(false);
    await inTime(look);
    expect([await one.access.closesByWallet(true), await one.access.frozenNow()]).toEqual([false, false]);
    expect(await inTime(one.access.allow('trading'))).toMatchObject({ refused: 'trade.account_frozen_self' });
    for (const says of [true, null]) {
      anew = says;
      expect([await one.access.closesByWallet(true), await one.access.frozenNow()]).toEqual([true, true]);
    }
    // An unrelated no in between says nothing about the freeze.
    freeze.startSays = 'TEST.busy';
    expect(await inTime(one.access.allow('trading'))).toMatchObject({ refused: 'TEST.busy' });
    expect([await one.access.closesByWallet(true), await one.access.frozenNow()]).toEqual([true, true]);
    freeze.startSays = 'trade.account_frozen_self';
    // Opened again, on whichever device: a new trade is asked for as ever, without the page being loaded anew.
    anew = false;
    expect([await one.access.closesByWallet(true), await one.access.frozenNow()]).toEqual([false, false]);
    expect(await inTime(one.access.allow('trading'))).toMatchObject({ refused: 'trade.account_frozen_self' });
    anew = true;
    expect(await one.access.closesByWallet(true)).toBe(true);
    const stop = one.access.start();
    one.signedIn(false);
    expect(one.access.acting().session()?.closesByWallet).toBeUndefined();
    stop();
  });
});
