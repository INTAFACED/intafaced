import { profileEnvFor } from '../owner-settings.mjs';

export function wsBenchCeiling(raw) {
  if (raw === undefined || raw === '') return {};
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 10_000)
    throw new Error(`LOCAL_STACK_WS_MAX_CONNECTIONS must be a whole number from 1 to 10000 (got ${JSON.stringify(raw)})`);
  return { WS_MAX_CONNECTIONS: raw, WS_MUX_MAX_SEATS: raw };
}

export function wsPerIpCeiling(raw) {
  if (raw === undefined || raw === '') return {};
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 10_000)
    throw new Error(`LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS must be a whole number from 1 to 10000 (got ${JSON.stringify(raw)})`);
  return { WS_PER_IP_MAX_CONNECTIONS: raw };
}

export default ({ c, secrets, urlOf, PORTS, CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, PUBLIC_ORIGIN }) => ({
  name: 'ws',
  env: () => {
    const shared = c('svc-ws', PORTS.ws);
    for (const key of [
      'INTERNAL_SERVICE_SECRET',
      'EDGE_PRINCIPAL_SECRET',
      'EDGE_PRINCIPAL_PUBLIC_KEY',
      'EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS',
      'EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS',
      'DATABASE_URL',
    ])
      delete shared[key];
    return {
      ...shared,
      MATCHING_URL: urlOf('matching'),
      TRADE_URL: urlOf('trade'),
      IDENTITY_URL: urlOf('identity'),
      IDENTITY_OWNERSHIP_SECRET: secrets.wsAuthority,
      WS_STATUS_READ_SECRET: secrets.wsStatusRead,
      EDGE_ALLOWED_ORIGINS: `${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN}`,
      ...profileEnvFor('ws', 'test'),
      ...(PUBLIC_ORIGIN ? { WS_TRUST_PROXY: '127.0.0.1' } : {}),
      ...(process.env.LOCAL_STACK_WS_IP_BAN_SECONDS === 'off' ? { WS_PER_IP_BAN_SECONDS: '' } : {}),
      ...wsBenchCeiling(process.env.LOCAL_STACK_WS_MAX_CONNECTIONS),
      ...wsPerIpCeiling(process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS),
    };
  },
});
