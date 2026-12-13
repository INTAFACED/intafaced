import { profileEnvFor } from '../owner-settings.mjs';

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN }) => ({
  name: 'quant',
  env: () => ({
    ...c('svc-quant', PORTS.quant),
    DATABASE_URL: dbUrl('svc_quant', secrets),
    TRADE_URL: urlOf('trade'),
    TEST_AGE_DOOR: 'on',
    ...profileEnvFor('quant', 'dev'),
    ...(process.env.LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS
      ? { QUANT_LAKE_CAPTURE_SECONDS: process.env.LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS }
      : {}),
    QUANT_EMBED_ORIGINS: process.env.LOCAL_STACK_QUANT_EMBED_ORIGINS === 'off' ? '' : CUSTOMER_ORIGIN,
    ...(process.env.LOCAL_STACK_QUANT_LIBRARY_LICENCES === 'off' ? { QUANT_LIBRARY_LICENCES: '' } : {}),
    ...(process.env.LOCAL_STACK_QUANT_DEFAULT_QUOTA_PROFILE === 'off' ? { QUANT_DEFAULT_QUOTA_PROFILE: '' } : {}),
  }),
});
