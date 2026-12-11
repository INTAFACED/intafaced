import { describe, expect, it } from 'vitest';
import { subAccountKeyRouteAllowed } from './api-key-account.js';

describe('subAccountKeyRouteAllowed (J-developer-15 #1: a sub-account key reaches only that account)', () => {
  it('refuses every other route, another method, and a request it cannot see', () => {
    expect(subAccountKeyRouteAllowed({ method: 'GET', path: '/api/v1/orders/open' })).toBe(false);
    expect(subAccountKeyRouteAllowed({ method: 'POST', path: '/api/v1/account/balance' })).toBe(false);
    expect(subAccountKeyRouteAllowed({ method: 'GET', path: '/api/v1/account/balance/' })).toBe(false);
    expect(subAccountKeyRouteAllowed(undefined)).toBe(false);
  });
});
