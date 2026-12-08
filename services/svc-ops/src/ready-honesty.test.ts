/**
 * GET /ready must not sell IDENTITY_URL / SUPPORT_URL as live peers
 * or as a constructed client. A set URL is config. This process does
 * not fetch; identity/support sources stay hardcoded-absent.
 */
import { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { OPS_IDENTITY_UNWIRED, OPS_SUPPORT_UNWIRED } from './codes.js';
import {
  OPS_IDENTITY_UNPROBED,
  OPS_SOURCE_HARDCODED_ABSENT,
  OPS_SUPPORT_UNPROBED,
  identityUrlHonesty,
  opsReadyUrlHonesty,
  supportUrlHonesty,
} from './ready-honesty.js';

const HARDCODED = {
  identitySource: OPS_SOURCE_HARDCODED_ABSENT,
  supportSource: OPS_SOURCE_HARDCODED_ABSENT,
} as const;

describe('ops ready honesty — URL-set is not live', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    while (apps.length) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('blank URLs are absent + unwired, never ok or live', () => {
    expect(opsReadyUrlHonesty({})).toEqual({
      identityUrlConfigured: false,
      supportUrlConfigured: false,
      identity: { status: 'absent', code: OPS_IDENTITY_UNWIRED },
      support: { status: 'absent', code: OPS_SUPPORT_UNWIRED },
      ...HARDCODED,
    });
    expect(identityUrlHonesty('  ').status).not.toBe('ok');
    expect(supportUrlHonesty(undefined).status).not.toBe('ok');
  });

  it('set URLs are configured + unprobed, never live', () => {
    const body = opsReadyUrlHonesty({
      IDENTITY_URL: 'http://identity.test',
      SUPPORT_URL: 'http://support.test',
    });
    expect(body).toEqual({
      identityUrlConfigured: true,
      supportUrlConfigured: true,
      identity: { status: 'configured', code: OPS_IDENTITY_UNPROBED },
      support: { status: 'configured', code: OPS_SUPPORT_UNPROBED },
      ...HARDCODED,
    });
    expect(JSON.stringify(body)).not.toMatch(/"ok"/);
    expect(JSON.stringify(body)).not.toMatch(/live/i);
  });
  // What the booted index.ts serves on /ready, and that it fetches no peer: index-boot.test.ts.
});
