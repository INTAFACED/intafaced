import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PAIR, type LocalTestReferencePrices } from './local-test-reference.js';

export const TEST_REFERENCE_PATH = '/internal/test/p2p-reference' as const;

/**
 * The TEST reference door's route (J-p2p-03 #3): a signed stack call publishes a TEST reference price for one pair, or
 * none (`price: null`), while svc-p2p runs, so a journey moves the reference and sees an ad hidden and restored.
 *
 * Always mounted. Closed (no `LOCAL_TEST_P2P_REFERENCE_DOOR=on`, which svc-p2p refuses to start with outside APP_ENV
 * dev or test): `test_reference.door_closed`, and nothing changes. Body-bound service auth, as the TEST age door: a
 * replayed or edited body is refused, and svc-edge's key is refused because a call it signed is a customer's.
 */
export function registerTestReferenceDoor(
  app: FastifyInstance,
  deps: {
    source: LocalTestReferencePrices | undefined;
    internalSecret: string | undefined;
    s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
  },
): void {
  app.post(TEST_REFERENCE_PATH, async (req, reply) => {
    const auth = verifyServiceRequest(req, {
      verifier: deps.s2s?.verifier,
      mode: deps.s2s?.mode,
      legacySecret: deps.internalSecret,
      bodyBindMode: 'require',
    });
    if (auth.service === null || auth.service === 'svc-edge') {
      return reply
        .code(401)
        .send({ error: 'test_reference.unauthenticated', message: 'the TEST reference door answers a signed service call only' });
    }
    const answer = answerTestReferenceDoor(deps.source, req.body);
    if (answer.status === 200) req.log.warn({ ...answer.body, caller: auth.service }, 'TEST reference price set');
    return reply.code(answer.status).send(answer.body);
  });
}

/** The door's answer to one authenticated call. */
export function answerTestReferenceDoor(
  source: LocalTestReferencePrices | undefined,
  body: unknown,
): { status: number; body: Record<string, unknown> } {
  const setPrice = source?.setPrice;
  if (!setPrice) {
    return {
      status: 403,
      body: { error: 'test_reference.door_closed', message: 'the TEST reference door is closed: LOCAL_TEST_P2P_REFERENCE_DOOR is not on' },
    };
  }
  const parsed = z
    .object({ pair: z.string().regex(PAIR), price: z.string().max(40).nullable() })
    .strict()
    .safeParse(body);
  let price: Amount | null = null;
  if (parsed.success && parsed.data.price !== null) {
    try {
      price = parseAmount(parsed.data.price);
    } catch {
      price = 0n;
    }
  }
  if (!parsed.success || (price !== null && price <= 0n)) {
    return {
      status: 400,
      body: { error: 'test_reference.invalid', message: 'the body is { pair: "COIN/FIAT", price: a positive decimal string or null }' },
    };
  }
  setPrice(parsed.data.pair, price);
  return { status: 200, body: { ok: true, pair: parsed.data.pair, price: parsed.data.price } };
}
