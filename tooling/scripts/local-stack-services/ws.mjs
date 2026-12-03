import { profileEnvFor } from '../owner-settings.mjs';

/** The bench's TEST ceiling: nothing when unset, else both ceilings at `raw`, a whole number from 1 to 10000. */
export function wsBenchCeiling(raw) {
  if (raw === undefined || raw === '') return {};
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 10_000)
    throw new Error(`LOCAL_STACK_WS_MAX_CONNECTIONS must be a whole number from 1 to 10000 (got ${JSON.stringify(raw)})`);
  return { WS_MAX_CONNECTIONS: raw, WS_MUX_MAX_SEATS: raw };
}

/** The beta's TEST per-address cap (#12400): nothing when unset, else WS_PER_IP_MAX_CONNECTIONS at `raw`, 1 to 10000. */
export function wsPerIpCeiling(raw) {
  if (raw === undefined || raw === '') return {};
  if (!/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > 10_000)
    throw new Error(`LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS must be a whole number from 1 to 10000 (got ${JSON.stringify(raw)})`);
  return { WS_PER_IP_MAX_CONNECTIONS: raw };
}

export default ({ c, secrets, urlOf, PORTS, CUSTOMER_ORIGIN, CUSTOMER_LOCALHOST_ORIGIN, PUBLIC_ORIGIN }) => ({
  name: 'ws',
  env: () => {
    // svc-ws holds no service credential and no database (services/svc-ws/src/env.ts, FORBIDDEN_SERVICE_CREDENTIALS),
    // so the shared wiring's two service secrets are left out rather than handed to the public port.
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
      // The private and drop-copy doors check a customer's ownership with identity, the same way the edge does, with
      // svc-ws's own read key: identity refuses a ws read signed with the edge's (IDENTITY_WS_AUTHORITY_SECRET).
      IDENTITY_URL: urlOf('identity'),
      IDENTITY_OWNERSHIP_SECRET: secrets.wsAuthority,
      // The SBE consumer list's read key; svc-edge signs with the same one for the founder console (J-cex-spot-20 #3).
      WS_STATUS_READ_SECRET: secrets.wsStatusRead,
      EDGE_ALLOWED_ORIGINS: `${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN}`,
      // The labelled TEST stream limits (tooling/profiles/test-owner-values/ws.json): the multiplexed door mounts and
      // takes subscriptions (#8311), and the public depth socket opens with its depth, lag and listing limits
      // (J-cex-spot-14 #8). Every other WS_* owner value stays unset and refuses by its own *_unset code.
      ...profileEnvFor('ws', 'test'),
      // Behind the hosted beta's front on loopback, the per-IP guard reads the caller from that one hop (#11027), as Edge does.
      ...(PUBLIC_ORIGIN ? { WS_TRUST_PROXY: '127.0.0.1' } : {}),
      // `LOCAL_STACK_WS_IP_BAN_SECONDS=off` on a start or restart leaves the owner's ban time blank, so the storm ban is
      // off and svc-ws says so on GET /policy (J-developer-09 #6).
      ...(process.env.LOCAL_STACK_WS_IP_BAN_SECONDS === 'off' ? { WS_PER_IP_BAN_SECONDS: '' } : {}),
      // `LOCAL_STACK_WS_MAX_CONNECTIONS=<n>` raises the TEST socket ceiling per hub (and the multiplexed seat pool) for the
      // desk bench's 1,000 subscribers (tooling/bench/desk-bench.mjs, #12188); unset keeps the profile's TEST value.
      ...wsBenchCeiling(process.env.LOCAL_STACK_WS_MAX_CONNECTIONS),
      // `LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS=<n>` raises the TEST per-address cap for the hosted beta, where a room of
      // testers shares one network's address (tooling/beta/beta-host.mjs, #12400); unset keeps the profile's TEST value,
      // which J-developer-09 #6 storms.
      ...wsPerIpCeiling(process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS),
    };
  },
});
