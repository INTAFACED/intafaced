/**
 * CARD R-auth — session/API-key attribution mill (PTX-M01-R05).
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import {
  AUTH_ATTRIBUTION_MISSING,
  AUTH_ATTRIBUTION_MISSING_MESSAGE,
  HOUSE_MM_API_KEY_ID,
  attributionFromOrder,
  attributionFromPrincipal,
  hasAuthAttribution,
  houseMmAttribution,
  requireAuthAttribution,
  stampAuthAttribution,
  withCallAttribution,
  withFillCallAttribution,
} from './auth-attribution.js';
import { TradeError } from './types.js';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: '11111111-1111-4111-8111-111111111111',
    userId: '11111111-1111-4111-8111-111111111111',
    scopes: ['trade:write'],
    tier: 'basic',
    mfa: false,
    sid: '99999999-9999-4999-8999-999999999999',
    expiresAt: new Date('2026-09-04T00:00:00.000Z'),
    ...overrides,
  };
}

describe('R-auth attribution mill — stamp or refuse by name', () => {
  it('stamps session from the signed principal', () => {
    expect(attributionFromPrincipal(principal())).toEqual({
      sessionId: '99999999-9999-4999-8999-999999999999',
      apiKeyId: null,
    });
  });

  it('stamps API-key id when the principal is a key', () => {
    expect(attributionFromPrincipal(principal({ kid: 'key-7' }))).toEqual({
      sessionId: '99999999-9999-4999-8999-999999999999',
      apiKeyId: 'key-7',
    });
  });

  it('blank session and key refuse — never invents a session', () => {
    expect(() => attributionFromPrincipal(principal({ sid: '  ', kid: undefined }))).toThrow(TradeError);
    try {
      attributionFromPrincipal(principal({ sid: '', kid: '' }));
      throw new Error('expected refuse');
    } catch (err) {
      expect(err).toBeInstanceOf(TradeError);
      expect((err as TradeError).code).toBe(AUTH_ATTRIBUTION_MISSING);
      expect((err as TradeError).message).toBe(AUTH_ATTRIBUTION_MISSING_MESSAGE);
    }
    expect(stampAuthAttribution({ sessionId: null, apiKeyId: null })).toEqual({ sessionId: null, apiKeyId: null });
    expect(hasAuthAttribution(stampAuthAttribution({}))).toBe(false);
    expect(() => requireAuthAttribution(stampAuthAttribution({ sessionId: ' ', apiKeyId: null }))).toThrow(TradeError);
  });

  it('fill/order without stored attribution refuse rather than storing blank', () => {
    expect(() => attributionFromOrder({ sessionId: null, apiKeyId: null })).toThrow(TradeError);
    expect(attributionFromOrder({ sessionId: 'sess-1', apiKeyId: null }).sessionId).toBe('sess-1');
  });

  it('house MM uses a named API-key id, not a minted session UUID', () => {
    expect(houseMmAttribution()).toEqual({ sessionId: null, apiKeyId: HOUSE_MM_API_KEY_ID });
    expect(HOUSE_MM_API_KEY_ID).toBe('house-mm');
  });

  it('ledger meta carries the stamp — hold and two-sided fill', () => {
    const hold = postRecipeRequest(
      withCallAttribution(
        {
          recipe: 'orderHold',
          input: {
            orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            userId: '11111111-1111-4111-8111-111111111111',
            assetId: 'USDT',
            amount: '0.000000000000000001',
          },
        },
        { sessionId: 'sess-1', apiKeyId: null },
      ),
    ).request;
    expect(hold.meta).toMatchObject({ sessionId: 'sess-1', apiKeyId: null, orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });

    const fill = postRecipeRequest(
      withFillCallAttribution(
        {
          recipe: 'tradeFill',
          input: {
            fillId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            makerId: '22222222-2222-4222-8222-222222222222',
            takerId: '11111111-1111-4111-8111-111111111111',
            makerOrderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            takerOrderId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            baseAsset: 'BTC',
            quoteAsset: 'USDT',
            qty: '1',
            quoteAmount: '100',
            takerSide: 'buy',
            makerFeeBps: 10,
            takerFeeBps: 20,
          },
        },
        { sessionId: 'maker-sess', apiKeyId: null },
        { sessionId: null, apiKeyId: 'taker-key' },
      ),
    ).request;
    expect(fill.meta).toMatchObject({
      makerSessionId: 'maker-sess',
      makerApiKeyId: null,
      takerSessionId: null,
      takerApiKeyId: 'taker-key',
    });
  });

  it('source never invents a session and never imports WebAuthn', async () => {
    // Asked again and again with no session and no key, it refuses every time: nothing is minted in their place.
    for (let i = 0; i < 3; i++) {
      expect(() => attributionFromPrincipal(principal({ sid: undefined, kid: undefined }))).toThrow(
        expect.objectContaining({ code: AUTH_ATTRIBUTION_MISSING }),
      );
    }
    // With one, it stamps exactly what the signed principal carried, the same each time.
    const stamped = attributionFromPrincipal(principal({ sid: 'sess-fixed', kid: undefined }));
    expect(stamped).toEqual(attributionFromPrincipal(principal({ sid: 'sess-fixed', kid: undefined })));
    expect(stamped.sessionId).toBe('sess-fixed');
    // It reads attribution; it signs nobody in: nothing it exports is a passkey or WebAuthn step.
    const mill = await import('./auth-attribution.js');
    expect(Object.keys(mill).filter((name) => /webauthn|passkey|register|authenticat|challenge/i.test(name))).toEqual([]);
    // The service stamps it onto the order, the fill and the ledger: trade-service.test.ts,
    // 'stamps session id from the signed principal onto order, fill, and ledger'.
  });
});
