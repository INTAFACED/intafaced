import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { BOOT_EDGE_SECRET, bootNotify } from './testing/boot.js';

const PREFIX = '/trpc';

const USER = '11111111-1111-4111-8111-111111111111';


function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['notify:read', 'notify:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}



const running: FastifyInstance[] = [];


afterEach(async () => {
  while (running.length > 0) await running.pop()!.close();
});




describe('the mount proven above is the mount index.ts ships', () => {
  it('registers the same tRPC plugin at the same prefix this file requested', async () => {
    const booted = await bootNotify();
    try {
      expect(booted.trpc.prefix).toBe(PREFIX);
      const res = await booted.app.inject({ method: 'GET', url: `${PREFIX}/health` });
      expect(res.statusCode).toBe(200);
      expect(res.json().result.data).toMatchObject({ ok: true, service: 'svc-notify' });
    } finally {
      await booted.close();
    }
  });

  it('passes the original request to the signed edge and exact-body ops context', async () => {
    const booted = await bootNotify();
    try {
      const url = `${PREFIX}/notify.unreadCount`;
      const raw = encodePrincipal(principal());
      const signedByEdge = {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, BOOT_EDGE_SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      };
      const signed = await booted.app.inject({ method: 'GET', url, headers: signedByEdge });
      expect(signed.statusCode).toBe(200);
      const unsigned = await booted.app.inject({ method: 'GET', url, headers: { 'x-intafaced-region': 'DE' } });
      expect(unsigned.statusCode).toBe(401);
      const forged = await booted.app.inject({
        method: 'GET',
        url,
        headers: {
          ...signedByEdge,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, 'another-secret-that-is-not-the-edge-one', 'DE'),
        },
      });
      expect(forged.statusCode).toBe(401);
    } finally {
      await booted.close();
    }
  });

  it('hands the guest ingress context the whole request, so an ops call binds its exact body', async () => {
    const OPS = 'notify-ops-boot-placeholder-secret-long-x';
    const booted = await bootNotify({ NOTIFY_OPS_SERVICE_SECRET: OPS });
    try {
      const signedFor = JSON.stringify({ businessKey: 'acknowledgement:boot-1' });
      const post = (sent: string) =>
        booted.app.inject({
          method: 'POST',
          url: `${PREFIX}/guestNotifications.get`,
          payload: sent,
          headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-ops', OPS, signedFor) },
        });
      expect((await post(signedFor)).statusCode).toBe(200);
      expect((await post(JSON.stringify({ businessKey: 'acknowledgement:boot-2' }))).statusCode).toBe(401);
    } finally {
      await booted.close();
    }
  });
});

