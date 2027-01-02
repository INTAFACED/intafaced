import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preparedAnswerSchema, submitAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';
import { createVenueActions, type Acting, type VenueActions } from './send-action';
import { planMemory } from './send-memory';

const OWNER = '0x1111111111111111111111111111111111111111';
const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Agent: [{ name: 'source', type: 'string' }] },
  primaryType: 'Agent',
  message: { source: 'b' },
};
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-04T02:00:00.000Z' };
const LIMIT_WORDS =
  "today's loss on this account could not be read from TEST Venue just now, so your daily loss limit of 1000 USDC can't be checked; this opening order is refused. Closing (reduce-only) orders still go through";

const replies: Array<() => Response> = [];
const transport = createApiClient({
  fetch: async () => {
    const next = replies.shift();
    if (!next) throw new Error('TEST: no reply queued');
    return next();
  },
});
const venue = {
  prepare: vi.fn(async (input: { intent: { clientOrderKey: string }; signer: { role: string; address: string } }) => ({
    ok: true,
    data: {
      actionKey: input.intent.clientOrderKey,
      prepared: {
        venueId: 'hl',
        signer: input.signer,
        nonce: '7',
        venueClientOrderId: '0xcloid',
        typedData,
        digest: `0x${'cd'.repeat(32)}`,
      },
      reused: venue.prepare.mock.calls.length > 1,
      signed: false,
      lastOutcome: null,
    },
  })),
  submit: vi.fn((actionKey: string, signature: unknown) =>
    transport.rest('/venue/submit', submitAnswerSchema, { method: 'POST', body: { actionKey, signature } }),
  ),
};
const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0xownersig' }));
const connect = vi.fn(async () => ({ ok: true }) as { ok: true } | { ok: false; detail: string | null });

let actions: VenueActions;
beforeEach(() => {
  replies.length = 0;
  venue.prepare.mockClear();
  venue.submit.mockClear();
  sign.mockClear();
  connect.mockReset();
  connect.mockResolvedValue({ ok: true });
  const acting: Acting = {
    owner: OWNER,
    venue: { ...venue, release: vi.fn() } as Acting['venue'],
    sign,
    connect,
    session: () => null,
    say: (words: string) => words,
  };
  actions = createVenueActions(() => acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
});

const order = (key: string) =>
  ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '1000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  }) as const;
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });

describe('a submit refused before anything was sent', () => {
  it("the daily loss limit's fills unreadable at submit: the person reads the limit's refusal and can press again", async () => {
    replies.push(
      json(503, { code: 'ExchangeNotAvailable', message: LIMIT_WORDS, intafacedCode: 'trade.daily_loss_unreadable', sent: false }),
    );
    const refused = await actions.run(order('order:limit'));
    expect(refused).toEqual({ kind: 'refused', code: 'trade.daily_loss_unreadable', message: LIMIT_WORDS, beforeWallet: false });

    replies.push(json(200, { actionKey: 'order:limit', outcome: accepted, readBack: null }));
    const again = await actions.run(order('order:limit'));
    expect(again).toMatchObject({ kind: 'outcome', outcome: { definite: true, accepted: true } });
    expect(venue.submit).toHaveBeenCalledTimes(2);
  });

  it('a 503 that does not say nothing was sent (a send with no answer) still reads Not known', async () => {
    replies.push(
      json(503, { code: 'ExchangeNotAvailable', message: 'TEST: no answer to the send', intafacedCode: 'trade.venue.venue_down' }),
    );
    const result = await actions.run(order('order:no-answer'));
    expect(result).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });
});

const page = (status: number) => () => new Response('<!doctype html><title>TEST another version starts</title>', { status });
const unreadPrepare = (reply: () => Response) => {
  replies.push(reply);
  venue.prepare.mockImplementationOnce((async (body: unknown) =>
    transport.rest('/venue/prepare', preparedAnswerSchema, { method: 'POST', body })) as never);
};

describe('an answer of our own that nobody could read (#16862)', () => {
  // Catches: "The venue refused it" over an order the venue was never asked about.
  it.each([
    ['a page instead of an answer', page(200)],
    ['a page that says not found', page(404)],
    ['a page that says away', page(502)],
    ['our gateway without our service', json(502, { error: 'TEST away', code: 'edge.upstream_unavailable' })],
    [
      'no connection',
      () => {
        throw new Error('TEST no connection');
      },
    ],
  ])(
    'before anything was signed (%s), it says that this press sent nothing, blames nobody, and the next press goes out',
    async (_, reply) => {
      unreadPrepare(reply);
      const answer = await actions.run(order('order:unread'));
      expect(answer).toMatchObject({ kind: 'refused', code: 'trade.venue_prepare_unread', beforeWallet: true });
      expect(answer).toMatchObject({ message: 'Prepare unread' });
      expect([sign.mock.calls.length, venue.submit.mock.calls.length]).toEqual([0, 0]);

      venue.prepare.mockClear(); // The stand-in calls a second prepare "reused"; here nothing was kept of the first.
      replies.push(json(200, { actionKey: 'order:unread', outcome: accepted, readBack: null }));
      expect(await actions.run(order('order:unread'))).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
    },
  );

  // Catches: an order that may stand at the exchange, called refused because a second press couldn't be prepared.
  it.each(['run', 'resend'] as const)('while the same order is still without an answer, it stays not known (%s)', async (how) => {
    replies.push(page(502));
    const sent = await actions.run(order('order:lost'));
    expect(sent).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
    unreadPrepare(page(200));
    expect(await actions[how](order('order:lost'))).toEqual(sent);
    expect(venue.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: a signed order whose answer was a page, called refused and offered as if it never left.
  it('after it was signed and sent, it is not known, whatever the page said', async () => {
    replies.push(page(404));
    expect(await actions.run(order('order:sent'))).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });

  it('a refusal that could be read keeps its own code and words', async () => {
    unreadPrepare(json(422, { code: 'InvalidOrder', message: 'TEST closed', intafacedCode: 'trade.venue.market_halted' }));
    const answer = await actions.run(order('order:refused'));
    expect(answer).toEqual({ kind: 'refused', code: 'trade.venue.market_halted', message: 'TEST closed', beforeWallet: true });
  });

  // Catches: edge.module_killed and edge.upstream_unwired collapsing into PREPARE_UNREAD, showing wrong catalog copy, or masking a prior lost attempt.
  it.each([
    [
      'edge.module_killed',
      json(503, { error: 'TEST module killed', message: 'Something went wrong. Try again.', code: 'edge.module_killed' }),
    ],
    [
      'edge.upstream_unwired',
      json(503, { error: 'TEST unwired', message: 'No connection. Check your network.', code: 'edge.upstream_unwired' }),
    ],
  ])(
    'keeps %s as its real code with Prepare unread copy, and stays unknown after a lost send (project-state#5683)',
    async (code, reply) => {
      unreadPrepare(reply);
      const answer = await actions.run(order(`order:${code}`));
      expect(answer).toEqual({ kind: 'refused', code, message: 'Prepare unread', beforeWallet: true });

      // Once a submission is unanswered, a subsequent 503 with the same gateway code must keep it unknown.
      venue.prepare.mockClear();
      replies.push(page(502));
      const sent = await actions.run(order(`order:lost:${code}`));
      expect(sent).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
      unreadPrepare(reply);
      expect(await actions.run(order(`order:lost:${code}`))).toEqual(sent);
    },
  );

  // Catches: concurrent resend() calls for the same key sending parallel prepare + submit requests without inFlight dedup.
  it('deduplicates concurrent resend() calls for the same action key through inFlight (project-state#5683)', async () => {
    replies.push(page(502));
    const first = await actions.run(order('order:resend-dedup'));
    expect(first).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
    venue.prepare.mockClear();
    venue.submit.mockClear();

    let releasePrepare!: () => void;
    const gate = new Promise<void>((resolve) => {
      releasePrepare = resolve;
    });
    venue.prepare.mockImplementationOnce((async (input: {
      intent: { clientOrderKey: string };
      signer: { role: string; address: string };
    }) => {
      await gate;
      return {
        ok: true,
        data: {
          actionKey: input.intent.clientOrderKey,
          prepared: {
            venueId: 'hl',
            signer: input.signer,
            nonce: '7',
            venueClientOrderId: '0xcloid',
            typedData,
            digest: `0x${'cd'.repeat(32)}`,
          },
          reused: true,
          signed: true,
          lastOutcome: null,
        },
      };
    }) as never);
    replies.push(json(200, { actionKey: 'order:resend-dedup', outcome: accepted, readBack: null }));

    const p1 = actions.resend(order('order:resend-dedup'));
    const p2 = actions.resend(order('order:resend-dedup'));
    releasePrepare();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
    expect(r2).toEqual(r1);
    expect(venue.prepare).toHaveBeenCalledTimes(1);
    expect(venue.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: onSigned firing after givenUp was aborted during wallet signing even though nothing is sent.
  it('does not call onSigned when givenUp aborts while signing (project-state#5683)', async () => {
    const controller = new AbortController();
    const onSigned = vi.fn();
    sign.mockImplementationOnce(async () => {
      controller.abort();
      return { status: 'signed' as const, signature: '0xownersig' };
    });
    const result = await actions.run(order('order:aborted-sign'), { givenUp: controller.signal, onSigned });
    expect(result).toEqual({ kind: 'rejected' });
    expect(onSigned).not.toHaveBeenCalled();
    expect(venue.submit).not.toHaveBeenCalled();
    expect(actions.keptSignature('order:aborted-sign')).toBeUndefined();
  });

  // Catches: a person's own Stop written down as a crash of the app, so that the crashes that are real drown in it.
  it.each([
    ['a stop is no fault of the app', true],
    ['what else breaks in the moment of a stop is one', false],
  ])('%s', async (_is, isTheirs) => {
    const told = vi.fn();
    vi.stubGlobal('reportError', told);
    try {
      const controller = new AbortController();
      const stopped = { refused: 'next.stopped' };
      const why = isTheirs ? stopped : new Error('the memory is full');
      const pressed = actions.run(order('order:stopped'), {
        givenUp: controller.signal,
        onSigned: () => {
          controller.abort(stopped);
          throw why;
        },
      });
      await expect(pressed).rejects.toBe(why);
      // The report is written a few turns after the press has its answer.
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      expect(told.mock.calls).toEqual(isTheirs ? [] : [[why]]);
      expect(venue.submit).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Catches: resend() with a reloaded signature returning unknown on unreadable prepare without recording lost state or keeping the signature.
  it('after reload, resend() with a kept signature keeps unknown state and signature when prepare fails (project-state#5683)', async () => {
    const keptSig = { digest: `0x${'cd'.repeat(32)}`, signature: '0xreloaded', signedBy: OWNER };
    unreadPrepare(page(502));
    const first = await actions.resend(order('order:reload-lost'), { signature: keptSig });
    expect(first).toEqual({ kind: 'unknown', clientOrderId: null, nonce: null });
    expect(actions.keptSignature('order:reload-lost')).toEqual(keptSig);

    // A later run() or resend() while the gateway is still returning 502 must stay unknown, never PREPARE_UNREAD.
    unreadPrepare(page(502));
    expect(await actions.run(order('order:reload-lost'))).toEqual(first);
    unreadPrepare(page(502));
    expect(await actions.resend(order('order:reload-lost'))).toEqual(first);

    // When a subsequent resend() prepares cleanly and submit returns sent:false (edge.not_sent), preserve the real clientOrderId & nonce!
    replies.push(json(503, { code: 'edge.not_sent', message: 'TEST not sent', sent: false }));
    const refined = await actions.resend(order('order:reload-lost'));
    expect(refined).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });

  // Catches: declined wallet connection during resend() after a proven-unsent refusal falsely recording unknown in lost.
  it('resend() after a before-send submit refusal returns wallet_failed on declined connect without marking unknown (project-state#5683)', async () => {
    replies.push(
      json(503, { code: 'ExchangeNotAvailable', message: LIMIT_WORDS, intafacedCode: 'trade.daily_loss_unreadable', sent: false }),
    );
    const refused = await actions.run(order('order:unsent-connect-fail'));
    expect(refused).toMatchObject({ kind: 'refused', code: 'trade.daily_loss_unreadable' });

    // Wallet connection fails on resend: must report wallet_failed and NOT record unknown in lost!
    unreadPrepare(
      json(403, { code: 'WalletExpired', intafacedCode: 'trade.wallet_connection_expired', message: 'TEST connection expired' }),
    );
    connect.mockResolvedValueOnce({ ok: false, detail: 'TEST connect declined' });
    const declined = await actions.resend(order('order:unsent-connect-fail'));
    expect(declined).toEqual({ kind: 'wallet_failed', message: 'TEST connect declined' });

    // A later unreadable prepare must still say PREPARE_UNREAD (not a false unknown from the declined connect).
    unreadPrepare(page(502));
    expect(await actions.run(order('order:unsent-connect-fail'))).toMatchObject({
      kind: 'refused',
      code: 'trade.venue_prepare_unread',
    });
  });

  // Catches: sendPrepared() returning unknown without recording lost state so a later unreadable prepare downgrades it to refused.
  it('sendPrepared() records unknown state and clears it once a definite outcome arrives (project-state#5683)', async () => {
    const prepared = {
      actionKey: 'order:prepared-lost',
      prepared: {
        venueId: 'hl',
        signer: { role: 'owner' as const, address: OWNER },
        nonce: '7',
        venueClientOrderId: '0xcloid',
        typedData,
        digest: `0x${'cd'.repeat(32)}`,
      },
      reused: false,
      signed: false,
      lastOutcome: null,
    };
    replies.push(page(502));
    const first = await actions.sendPrepared(prepared, { intent: order('order:prepared-lost') });
    expect(first).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });

    unreadPrepare(page(502));
    expect(await actions.run(order('order:prepared-lost'))).toEqual(first);

    // Also covers already-signed unanswered prepared responses (signed: true, lastOutcome: null).
    const signedUnanswered = await actions.sendPrepared(
      { ...prepared, actionKey: 'order:prepared-signed-lost', signed: true, lastOutcome: null },
      { intent: order('order:prepared-signed-lost') },
    );
    expect(signedUnanswered).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
    unreadPrepare(page(502));
    expect(await actions.run(order('order:prepared-signed-lost'))).toEqual(signedUnanswered);

    // Once a definite outcome arrives through sendPrepared(), lost state clears cleanly.
    const settled = await actions.sendPrepared(
      { ...prepared, actionKey: 'order:prepared-signed-lost', signed: true, lastOutcome: { ...accepted, definite: true, accepted: true } },
      { intent: order('order:prepared-signed-lost') },
    );
    expect(settled).toMatchObject({ kind: 'outcome', outcome: { accepted: true }, reused: true });
    unreadPrepare(page(502));
    expect(await actions.run(order('order:prepared-signed-lost'))).toMatchObject({ kind: 'refused', code: 'trade.venue_prepare_unread' });
  });

  // Catches: run() or sendPrepared() resending an order whose prior attempt returned indefinite { definite: false } (HTTP 200) and downgrading it to refused when the gateway returns edge.not_sent.
  it('after an indefinite HTTP 200 outcome, edge.not_sent on a retry through run() keeps the order unknown (project-state#5683)', async () => {
    replies.push(json(200, { actionKey: 'order:lost-then-not-sent', outcome: { definite: false, reason: 'timeout' }, readBack: null }));
    const first = await actions.run(order('order:lost-then-not-sent'));
    expect(first).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });

    // Second run() resends the same signed bytes (e.g. prepare shows signed: true + resendLostWithSameSignature: true); gateway returns edge.not_sent.
    // Because the first attempt already reached the venue and timed out, submitSigned must keep it unknown and not mark refusedBeforeSend.
    venue.prepare.mockResolvedValueOnce({
      ok: true,
      data: {
        actionKey: 'order:lost-then-not-sent',
        prepared: {
          venueId: 'hl',
          signer: { role: 'owner', address: OWNER },
          nonce: '7',
          venueClientOrderId: '0xcloid',
          typedData,
          digest: `0x${'cd'.repeat(32)}`,
        },
        reused: true,
        signed: true,
        lastOutcome: null,
      },
    });
    replies.push(json(503, { code: 'edge.not_sent', message: 'TEST not sent', sent: false }));
    const second = await actions.run(order('order:lost-then-not-sent'), { resendLostWithSameSignature: true });
    expect(second).toEqual(first);
    expect(venue.submit).toHaveBeenCalledTimes(2);

    // Declined wallet reconnect on a further retry must keep the prior unknown (never wallet_failed or refusedBeforeSend).
    venue.prepare.mockResolvedValueOnce({
      ok: true,
      data: {
        actionKey: 'order:lost-then-not-sent',
        prepared: {
          venueId: 'hl',
          signer: { role: 'owner', address: OWNER },
          nonce: '7',
          venueClientOrderId: '0xcloid',
          typedData,
          digest: `0x${'cd'.repeat(32)}`,
        },
        reused: true,
        signed: true,
        lastOutcome: null,
      },
    });
    replies.push(json(403, { code: 'WalletExpired', intafacedCode: 'trade.wallet_connection_expired', message: 'TEST expired' }));
    connect.mockResolvedValueOnce({ ok: false, detail: 'TEST declined' });
    expect(await actions.run(order('order:lost-then-not-sent'), { resendLostWithSameSignature: true })).toEqual(first);

    // A later unreadable prepare must still return unknown as well.
    unreadPrepare(page(502));
    expect(await actions.run(order('order:lost-then-not-sent'))).toEqual(first);

    // Control: when the very first submit gets edge.not_sent, nothing ever left, so it stays refused (PREPARE_UNREAD).
    venue.prepare.mockClear();
    replies.push(json(503, { code: 'edge.not_sent', message: 'TEST first not sent', sent: false }));
    const fresh = await actions.run(order('order:fresh-not-sent'));
    expect(fresh).toMatchObject({ kind: 'refused', code: 'trade.venue_prepare_unread', beforeWallet: false });
  });

  // Catches: sendPrepared() (live retry path) and suffixed :retry: keys losing unknown state on edge.not_sent.
  it('sendPrepared() and server-suffixed :retry: keys keep unknown state on edge.not_sent retry (project-state#5683)', async () => {
    const prepared = {
      actionKey: 'move:1',
      prepared: {
        venueId: 'hl',
        signer: { role: 'owner' as const, address: OWNER },
        nonce: '8',
        venueClientOrderId: '0xcloid-move',
        typedData,
        digest: `0x${'ef'.repeat(32)}`,
      },
      reused: false,
      signed: false,
      lastOutcome: null,
    };
    replies.push(json(200, { actionKey: 'move:1', outcome: { definite: false, reason: 'timeout' }, readBack: null }));
    const first = await actions.sendPrepared(prepared, { intent: null });
    expect(first).toEqual({ kind: 'unknown', clientOrderId: '0xcloid-move', nonce: '8' });

    replies.push(json(503, { code: 'edge.not_sent', message: 'TEST not sent', sent: false }));
    const second = await actions.sendPrepared(prepared, { intent: null });
    expect(second).toEqual(first);
    expect(venue.submit).toHaveBeenCalledTimes(2);
    expect(sign).toHaveBeenCalledTimes(1);

    // Server-generated :retry:2 suffix on run(): lost is tracked under the submitted actionKey too.
    venue.submit.mockClear();
    const suffixedAnswer = {
      ok: true as const,
      data: {
        actionKey: 'order:suffixed:retry:2',
        prepared: {
          venueId: 'hl',
          signer: { role: 'owner' as const, address: OWNER },
          nonce: '9',
          venueClientOrderId: '0xcloid-r2',
          typedData,
          digest: `0x${'12'.repeat(32)}`,
        },
        reused: false,
        signed: false,
        lastOutcome: null,
      },
    };
    venue.prepare.mockResolvedValueOnce(suffixedAnswer);
    replies.push(json(200, { actionKey: 'order:suffixed:retry:2', outcome: { definite: false, reason: 'timeout' }, readBack: null }));
    const r1 = await actions.run(order('order:suffixed'), { retryRefused: true });
    expect(r1).toEqual({ kind: 'unknown', clientOrderId: '0xcloid-r2', nonce: '9' });

    venue.prepare.mockResolvedValueOnce({ ...suffixedAnswer, data: { ...suffixedAnswer.data, reused: true, signed: true } });
    replies.push(json(503, { code: 'edge.not_sent', message: 'TEST not sent', sent: false }));
    const r2 = await actions.run(order('order:suffixed'), { retryRefused: true, resendLostWithSameSignature: true });
    expect(r2).toEqual(r1);
    expect(venue.submit).toHaveBeenCalledTimes(2);
  });
});
