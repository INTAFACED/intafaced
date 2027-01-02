import path from 'node:path';
import { HOOK_PORTS } from '../local-test-facts.mjs';
import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, CUSTOMER_ORIGIN }) => ({
  name: 'notify',
  env: () => ({
    ...c('svc-notify', PORTS.notify),
    DATABASE_URL: dbUrl('svc_notify', secrets),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    NOTIFY_REQUIRED_CHANNELS: 'none',
    NOTIFY_MAX_DELIVERY_ATTEMPTS: '3',
    NOTIFY_VERIFY_TTL_MINUTES: '15',
    NOTIFY_VERIFY_CODE_PEPPER: secrets.notifyVerifyCodePepper,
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
    NOTIFY_MARKETS_LIST_LIMIT: '500',
    NOTIFY_INBOX_PAGE_SIZE: '20',
    NOTIFY_INBOX_UNREAD_CAP: '99',
    NOTIFY_STATUS_LINK_SECRET: secrets.notifyStatusLink,
    NOTIFY_STATUS_MAIL_TRANSPORT: 'local-outbox',
    NOTIFY_STATUS_MAIL_OUTBOX: path.join(STATE, 'status-mail-outbox.log'),
    NOTIFY_PUBLIC_ORIGIN: CUSTOMER_ORIGIN,
    NOTIFY_SUPPORT_SERVICE_SECRET: secrets.notifySupportService,
    // What the money rooms hold (`moneyRooms` in tooling/beta/beta-rooms-list.mjs) also says whether a device or an address of somebody went.
    NOTIFY_WAYS_READ_SECRET: secrets.moneyRooms,
    // A walk names its own pretend Telegram (tooling/walk/telegram.mjs), which is asked for what came. Never a real one: this takes no key.
    ...(process.env.LOCAL_STACK_TELEGRAM_API
      ? { NOTIFY_TELEGRAM_API: process.env.LOCAL_STACK_TELEGRAM_API, NOTIFY_TELEGRAM_BOT_TOKEN: '1:practice' }
      : {
          NOTIFY_TELEGRAM_TEST_OUTBOX: path.join(STATE, 'notify-telegram-outbox.log'),
          NOTIFY_TELEGRAM_WEBHOOK_SECRET: secrets.notifyTelegramWebhook,
          NOTIFY_TELEGRAM_BOT_NAME: '@intafaced_test_bot',
        }),
    ...(process.env.NOTIFY_PUSH_GATEWAY_URL && process.env.NOTIFY_PUSH_GATEWAY_TOKEN && process.env.NOTIFY_PUSH_PUBLIC_KEY
      ? {
          NOTIFY_PUSH_GATEWAY_URL: process.env.NOTIFY_PUSH_GATEWAY_URL,
          NOTIFY_PUSH_GATEWAY_TOKEN: process.env.NOTIFY_PUSH_GATEWAY_TOKEN,
          NOTIFY_PUSH_PUBLIC_KEY: process.env.NOTIFY_PUSH_PUBLIC_KEY,
        }
      : process.env.NOTIFY_PUSH_TEST_OUTBOX
        ? { NOTIFY_PUSH_TEST_OUTBOX: process.env.NOTIFY_PUSH_TEST_OUTBOX, NOTIFY_PUSH_PUBLIC_KEY: process.env.NOTIFY_PUSH_PUBLIC_KEY }
        : {}),
    TEST_AGE_DOOR: 'on',
  }),
});
