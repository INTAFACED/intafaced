import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import {
  LINKED_WALLETS_PATH,
  linkedWalletsSchema,
  retainRawBody,
  serviceAuthHeadersForBody,
  type LinkedWallets,
} from '@intafaced/contracts';
import { registerLinkedWalletsRoute } from './linked-wallets.js';

const SECRET = 'l'.repeat(32);
const USER = '11111111-1111-4111-8111-111111111111';
const ANSWER: LinkedWallets = { state: 'usable', wallets: [{ address: `0x${'ab'.repeat(20)}`, linkedAt: '2026-11-08T20:00:00.000Z' }] };

async function app(read: (userId: string) => Promise<LinkedWallets>) {
  const server = Fastify({ logger: false });
  retainRawBody(server);
  registerLinkedWalletsRoute(server, { read, internalSecret: SECRET });
  await server.ready();
  return server;
}

function post(payload: unknown, service = 'svc-agents') {
  const raw = JSON.stringify(payload);
  return {
    method: 'POST' as const,
    url: LINKED_WALLETS_PATH,
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody(service, SECRET, raw) },
    payload: raw,
  };
}

describe('POST /internal/linked-wallets', () => {
  it("answers svc-academy, which checks a course purchase is paid from the buyer's own wallet (J-academy-07)", async () => {
    const server = await app(async () => ANSWER);
    const res = await server.inject(post({ userId: USER }, 'svc-academy'));
    expect(res.statusCode).toBe(200);
    expect(linkedWalletsSchema.parse(res.json())).toEqual(ANSWER);
  });
});
