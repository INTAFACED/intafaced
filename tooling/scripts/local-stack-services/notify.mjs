import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import { HOOK_PORTS } from '../local-test-facts.mjs';
import { loadProfile } from '../owner-settings.mjs';

export const NOTIFY_EMPTY_NOTICES_DB = 'intafaced_local_test_notify_empty';
export const notifyNoticesOff = (env = process.env) => env.LOCAL_STACK_NOTIFY_NOTICES === 'off';
export function onEmptyNoticesDb(url) {
  const u = new URL(url);
  u.pathname = `/${NOTIFY_EMPTY_NOTICES_DB}`;
  return u.toString();
}
function localTestPushKey() {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
}
function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, CUSTOMER_ORIGIN }) => ({
  name: 'notify',
  env: () => ({
    ...c('svc-notify', PORTS.notify),
    DATABASE_URL: notifyNoticesOff() ? onEmptyNoticesDb(dbUrl('svc_notify', secrets)) : dbUrl('svc_notify', secrets),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    MATCHING_URL: urlOf('matching'),
    P2P_URL: urlOf('p2p'),
    NOTIFY_REQUIRED_CHANNELS: 'none',
    NOTIFY_MAX_DELIVERY_ATTEMPTS: '3',
    NOTIFY_VERIFY_TTL_MINUTES: '15',
    NOTIFY_ALERT_MAX_ACTIVE_PRICE: '20',
    BANK_PLANS_JSON: testValue('BANK_PLANS_JSON'),
    NOTIFY_ALERT_MAX_EXPIRY_DAYS: '30',
    NOTIFY_ALERT_TEXT_MAX_LENGTH: '200',
    NOTIFY_ALERT_MAX_CONDITIONS: '3',
    NOTIFY_ALERT_TRIGGER_LOG_DAYS: '7',
    NOTIFY_ALERT_FREQUENCIES: 'every_crossing',
    NOTIFY_ALERT_BURST_WINDOW_MINUTES: '10',
    NOTIFY_ALERT_BURST_MAX_TRIGGERS: '5',
    NOTIFY_ALERT_WEBHOOK_PORTS: `443,${HOOK_PORTS.alert}`,
    NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS: '5,5,5',
    NOTIFY_ALERT_WEBHOOK_TEST_LOOPBACK: 'on',
    ...(process.env.LOCAL_STACK_NOTIFY_EMAIL === 'on'
      ? { NOTIFY_EMAIL_TEST_OUTBOX: path.join(STATE, 'notify-mail-outbox.log'), NOTIFY_VERIFY_CODE_PEPPER: secrets.notifyVerifyCode }
      : {}),
    ...(process.env.LOCAL_STACK_NOTIFY_PUSH === 'on'
      ? {
          NOTIFY_PUSH_TEST_OUTBOX: path.join(STATE, 'notify-push-outbox.log'),
          NOTIFY_PUSH_PUBLIC_KEY: localTestPushKey(),
          NOTIFY_VERIFY_CODE_PEPPER: secrets.notifyVerifyCode,
        }
      : {}),
    NOTIFY_MARKETS_LIST_LIMIT: '500',
    NOTIFY_INBOX_PAGE_SIZE: '20',
    NOTIFY_INBOX_UNREAD_CAP: '99',
    NOTIFY_STATUS_LINK_SECRET: secrets.notifyStatusLink,
    ...(process.env.LOCAL_STACK_NOTIFY_STATUS_MAIL === 'off'
      ? {}
      : { NOTIFY_STATUS_MAIL_TRANSPORT: 'local-outbox', NOTIFY_STATUS_MAIL_OUTBOX: path.join(STATE, 'status-mail-outbox.log') }),
    NOTIFY_PUBLIC_ORIGIN: CUSTOMER_ORIGIN,
    NOTIFY_SUPPORT_SERVICE_SECRET: secrets.notifySupportService,
    NOTIFY_TELEGRAM_TEST_OUTBOX: path.join(STATE, 'notify-telegram-outbox.log'),
    NOTIFY_TELEGRAM_WEBHOOK_SECRET: secrets.notifyTelegramWebhook,
    NOTIFY_TELEGRAM_BOT_NAME: '@intafaced_test_bot',
    TEST_AGE_DOOR: 'on',
  }),
});
