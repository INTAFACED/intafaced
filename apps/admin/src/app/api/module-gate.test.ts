import { afterEach, describe, expect, it } from 'vitest';
import * as accounts from './accounts/route';
import * as crm from './crm/route';
import * as killSwitch from './kill-switch/route';
import * as ledgerFreeze from './ledger-freeze/route';
import * as operatorTools from './operator-tools/route';
import * as identityKeys from './identity-ops/keys/route';
import * as identityOauth from './identity-ops/oauth/route';
import * as custodyOps from './custody-ops/route';

const original = process.env.ADMIN_MODULES;
afterEach(() => {
  if (original === undefined) delete process.env.ADMIN_MODULES;
  else process.env.ADMIN_MODULES = original;
});

const get = (path: string) => new Request(`https://admin.example${path}`);
const post = (path: string) =>
  new Request(`https://admin.example${path}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });

const others = [
  ['kill-switch', killSwitch, '/api/kill-switch'],
  ['ledger-freeze', ledgerFreeze, '/api/ledger-freeze'],
  ['identity-ops keys', identityKeys, '/api/identity-ops/keys'],
  ['identity-ops oauth', identityOauth, '/api/identity-ops/oauth'],
  ['custody-ops', custodyOps, '/api/custody-ops'],
  ['operator-tools', operatorTools, '/api/operator-tools'],
] as const;

describe('route-level module gate', () => {
  it('ADMIN_MODULES=accounts: the other API handlers answer 404 before doing anything', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const [name, route, path] of others) {
      for (const res of [await route.GET(get(path)), await route.POST(post(path))]) {
        expect(res.status, name).toBe(404);
        expect(await res.json()).toEqual({ error: 'not_found' });
      }
    }
  });

  it('ADMIN_MODULES=accounts: the accounts handler is not 404 (it reaches its own auth)', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    expect((await accounts.GET(get('/api/accounts'))).status).not.toBe(404);
  });

  it('the founder names answer 404 without the module board, and reach their own auth with it', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    expect((await crm.GET(get('/api/crm?view=owners'))).status).toBe(404);
    process.env.ADMIN_MODULES = 'killswitches';
    expect((await crm.GET(get('/api/crm?view=owners'))).status).not.toBe(404);
  });

  it('unset: handlers are not gated (existing auth tests cover their behaviour)', async () => {
    delete process.env.ADMIN_MODULES;
    for (const [, route, path] of others) expect((await route.GET(get(path))).status).not.toBe(404);
  });
});
