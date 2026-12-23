import { expect, it, vi } from 'vitest';
import type { Scope } from '@intafaced/auth';
import postgres from 'postgres';
import { principalFor } from '../spot/testing.js';
import { CustomerOrdersAdmin } from './customer-orders.js';

const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const STAFF = '44444444-4444-4444-8444-444444444444';

// Catches: a customer's orders opened by staff who may not look customers up. The recorded replies only try staff with every permission or with none.
it.each<[string, Scope[]]>([
  ['reads the trading desk but may not look customers up', ['admin:read']],
  ['looks customers up but may not read the trading desk', ['support:lookup']],
])("a customer's orders stay closed to staff who %s, and nothing is read", async (_who, scopes) => {
  const sql = postgres({ host: '127.0.0.1', port: 1 });
  const begin = vi.spyOn(sql, 'begin');
  const orders = new CustomerOrdersAdmin({ sql, now: () => new Date('2026-12-23T00:00:00.000Z') });
  await expect(orders.read({ ...principalFor(STAFF), scopes }, { userId: CUSTOMER, limit: 10 })).rejects.toMatchObject({
    code: 'scope.denied',
  });
  expect(begin).not.toHaveBeenCalled();
});
