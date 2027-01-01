import { loadProfile } from '../owner-settings.mjs';

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN }) => ({
  name: 'support',
  env: () => ({
    ...c('svc-support', PORTS.support),
    DATABASE_URL: dbUrl('svc_support', secrets),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    SUPPORT_COMMENT_CAP: '50',
    SUPPORT_FRAUD_GROUP: 'TEST Compliance',
    ...(process.env.LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS === 'off'
      ? {}
      : { SUPPORT_OFFICIAL_CHANNELS: loadProfile().values.SUPPORT_OFFICIAL_CHANNELS.value }),
    SUPPORT_ALL_GROUPS_ROLES: 'lead',
    SUPPORT_CUSTOMER_SEES: 'priority,type',
    NOTIFY_URL: urlOf('notify'),
    NOTIFY_SUPPORT_SERVICE_SECRET: secrets.notifySupportService,
    SUPPORT_PUBLIC_ORIGIN: CUSTOMER_ORIGIN,
    SUPPORT_GUEST_ADDRESS_KEY: secrets.supportGuestAddress,
    SUPPORT_GUEST_LINK_TTL_MINUTES: '30',
    TEST_AGE_DOOR: 'on',
    SUPPORT_GUEST_RATE_LIMIT: '3',
    SUPPORT_GUEST_RATE_WINDOW_SECONDS: '3600',
    SUPPORT_GUEST_RETENTION_DAYS: '30',
  }),
});
