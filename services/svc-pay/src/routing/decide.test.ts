import { describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { MemoryChain } from '../rails/chain-port.js';
import { RailRegistry } from '../rails/registry.js';
import { REFERENCE_RAIL_ROUTING_PROFILES, selectSmartCheckoutRail, type RailRoutingProfile } from './decide.js';

/**
 * Unit card — pay.routing product path · approval-rate honesty
 *
 * 1. Promise: geo/method/risk routing; refuse when data missing; blank/zero
 *    success-rate cannot win a rail; operator-declared rates may rank.
 * 2. Reachable break: tip chose a rail with no declared success fraction.
 * 3. Done bar: blank rate cannot win; declared rate may rank; missing
 *    geo/method/risk still `pay.routing_input_missing`.
 * 4. Class M-adjacent (chooses money path) but moves no value.
 * 5. Paths: services/svc-pay/src/routing/** + routing-inputs — not checkout money paths.
 */

function registry(): RailRegistry {
  return new RailRegistry([
    new CryptoNativeAdapter({
      chain: new MemoryChain(),
      secret: 'routing-crypto-test-secret-at-least-32',
      minConfirmations: 6,
      toleranceSeconds: 300,
    }),
    new CardSandboxAdapter({ secret: 'routing-decide-test-secret-at-least-32-chars', toleranceSeconds: 300 }),
  ]);
}

const preference = ['crypto-native', 'card-sandbox'] as const;

/** Test-only operator-declared fractions — never baked into REFERENCE profiles. */
function withDeclaredRates(profiles: readonly RailRoutingProfile[], rates: Readonly<Record<string, string>>): RailRoutingProfile[] {
  return profiles.map((p) => {
    const successRate = rates[p.railId];
    return successRate === undefined ? { ...p } : { ...p, successRate };
  });
}

describe('selectSmartCheckoutRail — geo/method/risk product path', () => {
















  it('equal declared rates keep the earlier preference entry and do not call the later slot outranked', () => {
    const profiles: RailRoutingProfile[] = [
      {
        railId: 'crypto-native',
        methods: ['card'],
        countries: ['*'],
        riskBands: ['low'],
        successRate: '0.80',
      },
      {
        railId: 'card-sandbox',
        methods: ['card'],
        countries: ['*'],
        riskBands: ['low'],
        successRate: '0.80',
      },
    ];
    const decision = selectSmartCheckoutRail({
      inputs: { geoCountry: 'US', method: 'card', riskBand: 'low' },
      preference,
      profiles,
      rails: registry(),
      policy: 'allow-sandbox',
    });
    expect(decision.chosenRailId).toBe('crypto-native');
    expect(decision.adapter.id).toBe('crypto-native');
    expect(decision.considered.find((e) => e.railId === 'crypto-native')).toEqual({
      railId: 'crypto-native',
      outcome: 'chosen',
    });
    expect(decision.considered.find((e) => e.railId === 'card-sandbox')).toEqual({
      railId: 'card-sandbox',
      outcome: 'skipped',
      reason: 'tied-declared-rate-lost-preference-order',
    });
    expect(decision.considered.some((e) => e.reason === 'outranked-success-rate')).toBe(false);
  });

  it('the same rail id listed twice records one chosen entry', () => {
    const decision = selectSmartCheckoutRail({
      inputs: { geoCountry: 'DE', method: 'crypto', riskBand: 'low' },
      preference: ['crypto-native', 'crypto-native'],
      profiles: withDeclaredRates(REFERENCE_RAIL_ROUTING_PROFILES, { 'crypto-native': '0.91' }),
      rails: registry(),
      policy: 'allow-sandbox',
    });
    expect(decision.chosenRailId).toBe('crypto-native');
    const chosen = decision.considered.filter((e) => e.outcome === 'chosen');
    expect(chosen).toEqual([{ railId: 'crypto-native', outcome: 'chosen' }]);
    expect(decision.considered).toEqual([
      { railId: 'crypto-native', outcome: 'chosen' },
      {
        railId: 'crypto-native',
        outcome: 'skipped',
        reason: 'tied-declared-rate-lost-preference-order',
      },
    ]);
  });

});
