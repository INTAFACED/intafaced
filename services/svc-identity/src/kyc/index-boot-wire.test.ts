import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PROD_TOTP_KEY_REQUIRED, SIGNING_ENC_KEY_REQUIRED } from '../auth/totp-crypto.js';
import { BOOT_TIMEOUT_MS, bootIdentity, lastBootTrace } from '../boot.testkit.js';

const KEY = () => randomBytes(32).toString('base64');
const HOSTED = { INTERNAL_SERVICE_BODY_BIND: 'require', WEBAUTHN_ENABLED: 'off' };

describe('prod boot refuses a missing IDENTITY_TOTP_SECRET_KEY', () => {
  it(
    'a prod start without the TOTP key, or without the signing key, stops before it opens the database or a server',
    async () => {
      await expect(
        bootIdentity({ ...HOSTED, APP_ENV: 'prod', IDENTITY_TOTP_SECRET_KEY: undefined, API_KEY_SIGNING_ENC_KEY: KEY() }),
      ).rejects.toThrow(PROD_TOTP_KEY_REQUIRED);
      const noTotp = lastBootTrace();
      expect(noTotp?.connections).toBe(0);
      expect(noTotp?.servers).toBe(0);
      expect(noTotp?.listens).toBe(0);
      await expect(
        bootIdentity({
          ...HOSTED,
          APP_ENV: 'prod',
          IDENTITY_TOTP_SECRET_KEY: randomBytes(16).toString('base64'),
          API_KEY_SIGNING_ENC_KEY: KEY(),
        }),
      ).rejects.toThrow(PROD_TOTP_KEY_REQUIRED);

      await expect(
        bootIdentity({ ...HOSTED, APP_ENV: 'prod', IDENTITY_TOTP_SECRET_KEY: KEY(), API_KEY_SIGNING_ENC_KEY: undefined }),
      ).rejects.toThrow(SIGNING_ENC_KEY_REQUIRED);
      expect(lastBootTrace()?.listens).toBe(0);
      await expect(
        bootIdentity({ ...HOSTED, APP_ENV: 'prod', IDENTITY_TOTP_SECRET_KEY: KEY(), API_KEY_SIGNING_ENC_KEY: 'not-a-key' }),
      ).rejects.toThrow(SIGNING_ENC_KEY_REQUIRED);
      await expect(bootIdentity({ ...HOSTED, APP_ENV: 'staging', API_KEY_SIGNING_ENC_KEY: undefined })).rejects.toThrow(
        SIGNING_ENC_KEY_REQUIRED,
      );
      expect(lastBootTrace()?.connections).toBe(0);

      const stack = await bootIdentity({ IDENTITY_TOTP_SECRET_KEY: undefined, API_KEY_SIGNING_ENC_KEY: undefined });
      expect(lastBootTrace()?.listens).toBe(1);
      expect((await stack.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    },
    BOOT_TIMEOUT_MS,
  );
});
