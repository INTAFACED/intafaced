import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { AuthError, type AuthService } from './auth-service.js';
import { bindApiKeyAccount, installApiKeyAccountExchange, requestAccountAls } from './bind-api-key-account.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

function fakeSql(queue: unknown[][]) {
  let i = 0;
  const fn = async () => {
    const rows = queue[i] ?? [];
    i += 1;
    return rows;
  };
  return fn as unknown as Parameters<typeof bindApiKeyAccount>[0];
}

const USER = 'u';
const KEY = 'k';
const ACC = 'acc-a';
const OTHER = 'acc-b';

describe('installApiKeyAccountExchange', () => {
  it('bound key: missing/other account or missing/foreign/revoked sub-account refuses; owned live match exchanges; unbound stays open', async () => {
    const exchanged: string[] = [];
    const auth = {
      async exchangeApiKey(key: string) {
        exchanged.push(key);
        return { accessToken: 't', expiresAt: new Date(TEST_NOW_MS), userId: USER, keyId: KEY, scopes: [], mode: 'live' as const };
      },
    };
    const liveBoundRow = {
      account_id: ACC,
      user_id: USER,
      sub_account_id: ACC,
      sub_account_owner: USER,
      sub_account_revoked: false,
    };
    const boundSql = fakeSql([
      [liveBoundRow],
      [liveBoundRow],
      [liveBoundRow],
      [{ ...liveBoundRow, sub_account_id: null, sub_account_owner: null, sub_account_revoked: null }],
      [{ ...liveBoundRow, sub_account_owner: 'stranger' }],
      [{ ...liveBoundRow, sub_account_revoked: true }],
      [liveBoundRow],
    ]);
    installApiKeyAccountExchange(auth as unknown as AuthService, boundSql);

    await expect(auth.exchangeApiKey('secret')).rejects.toBeInstanceOf(AuthError);
    await expect(auth.exchangeApiKey('secret')).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    await expect(requestAccountAls.run(OTHER, () => auth.exchangeApiKey('secret'))).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
    await expect(requestAccountAls.run(ACC, () => auth.exchangeApiKey('secret'))).rejects.toMatchObject({
      code: 'auth.api_key_revoked',
    });
    await expect(requestAccountAls.run(ACC, () => auth.exchangeApiKey('secret'))).rejects.toMatchObject({
      code: 'auth.api_key_revoked',
    });
    await expect(requestAccountAls.run(ACC, () => auth.exchangeApiKey('secret'))).rejects.toMatchObject({
      code: 'auth.api_key_revoked',
    });
    await expect(requestAccountAls.run(ACC, () => auth.exchangeApiKey('secret'))).resolves.toMatchObject({
      accessToken: 't',
    });
    expect(exchanged).toEqual(['secret']);

    const open = {
      async exchangeApiKey(key: string) {
        return { accessToken: key, expiresAt: new Date(TEST_NOW_MS), userId: USER, keyId: KEY, scopes: [], mode: 'live' as const };
      },
    };
    installApiKeyAccountExchange(open as unknown as AuthService, fakeSql([[{ account_id: null }]]));
    await expect(open.exchangeApiKey('legacy')).resolves.toMatchObject({ accessToken: 'legacy' });
  });
});
