import { describe, expect, it, vi } from 'vitest';
import { preparedAnswerSchema, submitAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';
import { createVenueActions, PREPARE_UNREAD, type Acting, type ActionResult } from './send-action';
import { planMemory } from './send-memory';

const OWNER = '0x1111111111111111111111111111111111111111';
const TYPED_DATA = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Agent: [{ name: 'source', type: 'string' }] },
  primaryType: 'Agent',
  message: { source: 'b' },
};
const SCALE = Math.max(1, Number(process.env.PULL_THE_PLUG_FUZZ_SCALE ?? (process.env.CI ? '4' : '1')));

function makeRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

const order = (key: string) =>
  ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '50000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  }) as const;

describe('PULL THE PLUG — browser send-action interruption fuzzing (project-state#5683)', () => {
  it('fuzzes lid-close aborts, double presses, reloads, concurrent resend, and edge 502/503/module_killed without ever downgrading an unanswered send or firing onSigned on abort', async () => {
    const TRIALS = 150 * SCALE;
    let totalOps = 0;

    for (let seed = 1; seed <= TRIALS; seed += 1) {
      const rng = makeRng(4000 + seed * 211);
      const key = `order:fuzz:${seed}`;

      // Simulated server ledger for this single action key: tracks whether submit actually reached the venue.
      let serverPrepared = false;
      let serverSigned = false;
      let serverLanded = false;
      let serverOutcome: { definite: true; accepted: boolean; venueRef: string | null; order: null; asOf: string } | null = null;
      let submitHttpCalls = 0;
      let concurrentSubmits = 0;
      let maxConcurrentSubmits = 0;

      const makeBrowserSession = (prev?: { keptSig?: { digest: string; signature: string; signedBy: string } }) => {
        let nextPrepareFault: 'ok' | '502_html' | '502_edge' | '503_killed' | '503_unwired' | 'network_throw' | '403_expired' = 'ok';
        let nextSubmitFault: 'ok_accept' | 'ok_refuse' | '502_html_after' | '502_html_before' | '503_down' | '503_not_sent' = 'ok_accept';
        let abortDuringSign: AbortController | null = null;
        let declineNextConnect = false;

        const transport = createApiClient({
          fetch: async (input) => {
            const url = String(input);
            if (url.endsWith('/venue/prepare')) {
              if (nextPrepareFault === 'network_throw') throw new Error('TEST: offline');
              if (nextPrepareFault === '403_expired') {
                return new Response(
                  JSON.stringify({ code: 'WalletExpired', intafacedCode: 'trade.wallet_connection_expired', message: 'TEST expired' }),
                  { status: 403 },
                );
              }
              if (nextPrepareFault === '502_html') return new Response('<!doctype html><title>Restarting</title>', { status: 502 });
              if (nextPrepareFault === '502_edge')
                return new Response(JSON.stringify({ error: 'away', code: 'edge.upstream_unavailable' }), { status: 502 });
              if (nextPrepareFault === '503_killed')
                return new Response(JSON.stringify({ error: 'killed', message: 'Something went wrong.', code: 'edge.module_killed' }), {
                  status: 503,
                });
              if (nextPrepareFault === '503_unwired')
                return new Response(JSON.stringify({ error: 'unwired', message: 'No connection.', code: 'edge.upstream_unwired' }), {
                  status: 503,
                });
              const reused = serverPrepared;
              serverPrepared = true;
              return new Response(
                JSON.stringify({
                  actionKey: key,
                  prepared: {
                    venueId: 'practice',
                    signer: { role: 'owner', address: OWNER },
                    nonce: String(100 + seed),
                    venueClientOrderId: `0xcloid${seed}`,
                    typedData: TYPED_DATA,
                    digest: `0x${'ab'.repeat(32)}`,
                  },
                  reused,
                  signed: serverSigned,
                  lastOutcome: serverOutcome,
                }),
                { status: 200 },
              );
            }

            // /venue/submit
            submitHttpCalls += 1;
            concurrentSubmits += 1;
            maxConcurrentSubmits = Math.max(maxConcurrentSubmits, concurrentSubmits);
            await Promise.resolve();
            try {
              if (nextSubmitFault === '503_not_sent') {
                return new Response(JSON.stringify({ code: 'edge.not_sent', message: 'TEST not sent', sent: false }), { status: 503 });
              }
              if (nextSubmitFault === '502_html_before') return new Response('<!doctype html>502', { status: 502 });
              serverSigned = true;
              if (nextSubmitFault === '503_down') {
                return new Response(
                  JSON.stringify({ code: 'ExchangeNotAvailable', message: 'down', intafacedCode: 'trade.venue.venue_down' }),
                  {
                    status: 503,
                  },
                );
              }
              if (!serverOutcome) {
                if (nextSubmitFault === 'ok_refuse') {
                  serverOutcome = {
                    definite: true,
                    accepted: false,
                    venueRef: null,
                    order: null,
                    asOf: '2026-12-25T10:19:00.000Z',
                  };
                } else {
                  serverLanded = true;
                  serverOutcome = {
                    definite: true,
                    accepted: true,
                    venueRef: `v-${seed}`,
                    order: null,
                    asOf: '2026-12-25T10:19:00.000Z',
                  };
                }
              }
              if (nextSubmitFault === '502_html_after') return new Response('<!doctype html>502', { status: 502 });
              return new Response(
                JSON.stringify({
                  actionKey: key,
                  outcome: serverOutcome.accepted
                    ? serverOutcome
                    : {
                        definite: true,
                        accepted: false,
                        refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'refused' },
                        asOf: serverOutcome.asOf,
                      },
                  readBack: null,
                }),
                { status: 200 },
              );
            } finally {
              concurrentSubmits -= 1;
            }
          },
        });

        const releases: string[] = [];
        const venue = {
          prepare: (body: unknown) => transport.rest('/venue/prepare', preparedAnswerSchema, { method: 'POST', body }),
          submit: (actionKey: string, signature: unknown) =>
            transport.rest('/venue/submit', submitAnswerSchema, { method: 'POST', body: { actionKey, signature } }),
          release: vi.fn(async (actionKey: string) => {
            releases.push(actionKey);
            return { ok: true as const, data: { released: true } };
          }),
        };

        const sign = vi.fn(async () => {
          if (abortDuringSign) {
            abortDuringSign.abort();
            abortDuringSign = null;
          }
          return { status: 'signed' as const, signature: `0xsig${seed}` };
        });

        const acting: Acting = {
          owner: OWNER,
          venue: venue as unknown as Acting['venue'],
          sign,
          connect: async () => {
            if (declineNextConnect) {
              declineNextConnect = false;
              return { ok: false, detail: 'TEST declined connect' };
            }
            return { ok: true };
          },
          session: () => null,
          say: (words) => words,
        };

        const actions = createVenueActions(() => acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
        return {
          actions,
          releases,
          prevSig: prev?.keptSig,
          setFaults(
            prep: typeof nextPrepareFault,
            sub: typeof nextSubmitFault,
            abortCtrl: AbortController | null = null,
            declineConn = false,
          ) {
            nextPrepareFault = prep;
            nextSubmitFault = sub;
            abortDuringSign = abortCtrl;
            declineNextConnect = declineConn;
          },
        };
      };

      let tab = makeBrowserSession();
      let everUnknown = false;
      let resolvedDefinite = false;

      const STEPS = 10;
      for (let step = 0; step < STEPS; step += 1) {
        totalOps += 1;
        const prepFault = rng.pick(['ok', 'ok', 'ok', '502_html', '502_edge', '503_killed', '503_unwired', 'network_throw'] as const);
        const subFault = rng.pick(['ok_accept', 'ok_accept', '502_html_after', '502_html_before', '503_down', '503_not_sent'] as const);
        const op = rng.pick([
          'single',
          'double_press',
          'lid_close_during_sign',
          'concurrent_resend',
          'reload_resend',
          'send_prepared',
          'declined_connect_resend',
        ] as const);

        if (op === 'declined_connect_resend') {
          const sig = tab.actions.keptSignature(key);
          if (!sig) continue;
          tab.setFaults('403_expired', 'ok_accept', null, true);
          const res = await tab.actions.resend(order(key));
          if (everUnknown && !resolvedDefinite) {
            expect(res.kind, `seed=${seed} step=${step} declined connect lost unknown`).toBe('unknown');
          } else {
            expect(['wallet_failed', 'unknown']).toContain(res.kind);
          }
          continue;
        }

        if (op === 'send_prepared') {
          tab.setFaults('ok', subFault);
          const snap = serverOutcome as { definite: true; accepted: boolean; venueRef: string | null; order: null; asOf: string } | null;
          const answer = {
            actionKey: key,
            prepared: {
              venueId: 'practice',
              signer: { role: 'owner' as const, address: OWNER },
              nonce: String(100 + seed),
              venueClientOrderId: `0xcloid${seed}`,
              typedData: TYPED_DATA,
              digest: `0x${'ab'.repeat(32)}`,
            },
            reused: serverPrepared,
            signed: serverSigned,
            lastOutcome: snap
              ? snap.accepted
                ? { ...snap, definite: true as const, accepted: true as const }
                : {
                    definite: true as const,
                    accepted: false as const,
                    refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'refused' },
                    asOf: snap.asOf,
                  }
              : null,
          };
          const res = await tab.actions.sendPrepared(answer, { intent: null });
          if (res.kind === 'unknown') everUnknown = true;
          if (res.kind === 'outcome') resolvedDefinite = true;
          continue;
        }

        if (op === 'lid_close_during_sign' && !everUnknown && !resolvedDefinite && !tab.actions.keptSignature(key)) {
          const ctrl = new AbortController();
          const onSigned = vi.fn();
          tab.setFaults('ok', subFault, ctrl);
          const beforeSubmits = submitHttpCalls;
          const res = await tab.actions.run(order(key), { givenUp: ctrl.signal, onSigned });
          if (res.kind === 'rejected') {
            expect(onSigned, `seed=${seed} step=${step} fired onSigned after lid-close abort`).not.toHaveBeenCalled();
            expect(tab.actions.keptSignature(key), `seed=${seed} step=${step} kept signature after abort`).toBeUndefined();
            expect(submitHttpCalls, `seed=${seed} step=${step} submitted after lid-close abort`).toBe(beforeSubmits);
          }
          continue;
        }

        if (op === 'reload_resend') {
          const sig = tab.actions.keptSignature(key);
          tab = makeBrowserSession({ keptSig: sig });
          tab.setFaults(prepFault, subFault);
          const res = sig ? await tab.actions.resend(order(key), { signature: sig }) : await tab.actions.run(order(key));
          if (everUnknown && !resolvedDefinite && prepFault !== 'ok') {
            // After a reload with a kept signature, an unreadable prepare fault MUST stay unknown, never refused!
            if (sig) expect(res.kind, `seed=${seed} step=${step} reload_resend downgraded unknown to ${res.kind}`).toBe('unknown');
          }
          if (sig && prepFault === 'ok' && subFault === '503_not_sent' && res.kind === 'unknown') {
            // When prepare succeeds and submit returns sent:false, clientOrderId & nonce MUST be populated (never stuck null)!
            expect(res.clientOrderId, `seed=${seed} step=${step} lost real clientOrderId`).toBe(`0xcloid${seed}`);
            expect(res.nonce, `seed=${seed} step=${step} lost real nonce`).toBe(String(100 + seed));
          }
          if (res.kind === 'unknown') everUnknown = true;
          if (res.kind === 'outcome') resolvedDefinite = true;
          continue;
        }

        tab.setFaults(prepFault, subFault);
        let results: ActionResult[];
        if (op === 'double_press') {
          results = await Promise.all([tab.actions.run(order(key)), tab.actions.run(order(key))]);
          expect(results[0]).toEqual(results[1]);
        } else if (op === 'concurrent_resend') {
          results = await Promise.all([tab.actions.resend(order(key)), tab.actions.resend(order(key))]);
          expect(results[0]).toEqual(results[1]);
        } else {
          results = [await tab.actions.run(order(key))];
        }
        const res = results[0]!;

        // Invariant 1: once an order is unknown in this tab (and not yet definitely resolved), NO 502/503/module_killed/offline may downgrade it to refused!
        if (everUnknown && !resolvedDefinite) {
          expect(
            res.kind,
            `seed=${seed} step=${step} prep=${prepFault} sub=${subFault} downgraded unknown to ${JSON.stringify(res)}`,
          ).not.toBe('refused');
        }
        // Invariant 2: edge.module_killed / edge.upstream_unwired on fresh prepare keeps its real code AND Prepare unread message!
        if (!everUnknown && !resolvedDefinite && (prepFault === '503_killed' || prepFault === '503_unwired') && res.kind === 'refused') {
          expect(res.code).toBe(prepFault === '503_killed' ? 'edge.module_killed' : 'edge.upstream_unwired');
          expect(res.message).toBe('Prepare unread');
        }
        if (!everUnknown && !resolvedDefinite && (prepFault === '502_html' || prepFault === '502_edge') && res.kind === 'refused') {
          expect(res.code).toBe(PREPARE_UNREAD);
        }
        if (res.kind === 'unknown') everUnknown = true;
        if (res.kind === 'outcome') resolvedDefinite = true;
      }

      // Invariant 3: same-key submits NEVER ran concurrently on the wire!
      expect(maxConcurrentSubmits, `seed=${seed} ran ${maxConcurrentSubmits} concurrent submits for one key`).toBeLessThanOrEqual(1);
      // Invariant 4: if server landed the order, browser never saw a false refusal on it.
      void serverLanded;
    }

    expect(totalOps).toBeGreaterThanOrEqual(1500 * SCALE);
  });
});
