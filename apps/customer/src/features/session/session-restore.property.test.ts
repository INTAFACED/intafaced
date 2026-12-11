import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSessionController, createSessionRefresher, type ChannelLike } from './session-restore';

// Signing out in one tab signs this tab out too, whatever it was doing when the word arrived: still restoring its
// sign-in at boot (the reply not back yet), signed in, or holding a session another tab just rotated. A boot reply
// that lands after the sign-out never brings the session back.

const USER = '11111111-1111-4111-8111-111111111111';
const AT = Date.parse('2035-01-01T00:00:00.000Z');
const session = (token: string, minutes: number) => ({
  userId: USER,
  accessToken: token,
  expiresAt: new Date(AT + minutes * 60_000).toISOString(),
});
const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200 });
const refusal = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { message: code, data: { intafacedCode: code } } }), { status });

/** What the identity service answers the boot refresh with. */
type Reply = { kind: 'session'; minutes: number } | { kind: 'refusal'; status: number; code: string } | { kind: 'down' };
const reply: fc.Arbitrary<Reply> = fc.oneof(
  fc.record({ kind: fc.constant('session' as const), minutes: fc.integer({ min: 5, max: 240 }) }),
  fc.record({
    kind: fc.constant('refusal' as const),
    status: fc.constantFrom(401, 403, 400),
    code: fc.constantFrom('auth.session_invalid', 'auth.account_frozen', 'BAD_REQUEST'),
  }),
  fc.constant({ kind: 'down' as const }),
);
function answer(r: Reply): Response {
  if (r.kind === 'session') return ok(session('boot-reply', r.minutes));
  if (r.kind === 'refusal') return refusal(r.status, r.code);
  return new Response('', { status: 503 });
}

/** A word another tab sends over the session channel. */
type Word = { type: 'logout' } | { type: 'session'; minutes: number } | { type: 'used' };
const word: fc.Arbitrary<Word> = fc.oneof(
  fc.constant({ type: 'logout' as const }),
  fc.record({ type: fc.constant('session' as const), minutes: fc.integer({ min: 5, max: 480 }) }),
  fc.constant({ type: 'used' as const }),
);
const onTheWire = (w: Word, n: number) =>
  w.type === 'session'
    ? { type: 'session', session: session('other-tab-' + n, w.minutes) }
    : w.type === 'used'
      ? { type: 'used', at: AT }
      : w;

describe("a sign-out in another tab ends this tab's session in every phase", () => {
  // Catches: the cross-tab handler dropping a sign-out word while the tab has no session yet (still restoring at
  // boot), so the boot reply that lands afterwards installs a session and the tab stays signed in after the person
  // signed out elsewhere. Types and lint cannot see the ordering, and the example tests pin one interleaving each, so
  // a reordered guard, a reply kind or a word sequence they do not name slips past them.
  it('once a sign-out word is heard, the tab ends signed out, however the boot reply and the other words interleave', async () => {
    const scenario = fc
      .record({ before: fc.array(word, { maxLength: 4 }), after: fc.array(word, { maxLength: 4 }), reply })
      .filter(({ before, after }) => [...before, ...after].some((w) => w.type === 'logout'));
    await fc.assert(
      fc.asyncProperty(scenario, async ({ before, after, reply: r }) => {
        let respond!: (response: Response) => void;
        const pending = new Promise<Response>((resolve) => {
          respond = resolve;
        });
        const fetcher = (async () => pending) as unknown as typeof fetch;
        const channel: ChannelLike = { onmessage: null, postMessage() {}, close() {} };
        const controller = createSessionController({
          refresher: createSessionRefresher({ fetch: fetcher, locks: null, retryDelayMs: 0 }),
          openChannel: () => channel,
          now: () => AT,
          logout: async () => ({ ok: true, data: { ok: true } }),
          tabMemory: { read: () => null, write() {} },
        });
        try {
          const boot = controller.start();
          expect(controller.getState().restoring).toBe(true);
          let n = 0;
          for (const w of before) channel.onmessage?.({ data: onTheWire(w, n++) });
          respond(answer(r));
          await boot;
          for (const w of after) channel.onmessage?.({ data: onTheWire(w, n++) });
          expect(controller.getState()).toMatchObject({ session: null, restoring: false });
        } finally {
          controller.stop();
        }
      }),
      // A seed of its own: fast-check's default seed reads the real clock, which this app's year-ahead run forbids.
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 2 ** 31) },
    );
  });
});
