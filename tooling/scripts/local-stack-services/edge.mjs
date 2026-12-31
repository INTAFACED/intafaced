import path from 'node:path';
import { profileEnvFor } from '../owner-settings.mjs';
import { edgeUpstreamsOff } from '../local-stack-profile.mjs';
import { edgeRooms, pagesBeside } from '../../beta/beta-rooms-list.mjs';

export default ({
  c,
  secrets,
  urlOf,
  PORTS,
  P,
  CUSTOMER_ORIGIN,
  CUSTOMER_LOCALHOST_ORIGIN,
  PUBLIC_ORIGIN,
  INVITATION_ORIGIN,
  EDGE_UPSTREAMS,
}) => ({
  name: 'edge',
  env: () => {
    const shared = c('svc-edge', PORTS.edge);
    delete shared.EDGE_PRINCIPAL_PUBLIC_KEY;
    delete shared.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS;
    const env = {
      ...shared,
      EDGE_PRINCIPAL_PRIVATE_KEY: secrets.edgePrincipalPrivateKey,
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
      IDENTITY_OWNERSHIP_SECRET: secrets.edgeAuthority,
      EDGE_ALLOWED_ORIGINS: `${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN},${INVITATION_ORIGIN}`,
      EDGE_RATE_LIMIT_ENABLED: 'true',
      EDGE_RATE_LIMIT_MAX: '6000',
      EDGE_RATE_LIMIT_WINDOW_MS: '60000',
      EDGE_BODY_LIMIT_BYTES: process.env.LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS === 'test' ? '14680064' : '1048576',
      ...(PUBLIC_ORIGIN ? { EDGE_TRUST_PROXY: '127.0.0.1', EDGE_REQUEST_LOGGING: 'false' } : {}),
      ...profileEnvFor('edge', 'dev'),
      EDGE_SANDBOX_HOSTS: `localhost:${PORTS.edge}`,
      EDGE_KILL_STATE_PATH: path.join(P.data, 'edge-kill-state.json'),
      EDGE_CARD_ART_DIR: process.env.EDGE_CARD_ART_DIR ?? '',
      EDGE_COMPLIANCE_QUEUE_PATH: path.join(P.data, 'edge-compliance-queue.json'),
      EDGE_RECONCILE_LAST_PATH: path.join(P.data, 'edge-reconcile-last.json'),
      // The services beside the app run where the beta's settings are read: on the beta, and on a walk's machine.
      ...edgeRooms(),
      EDGE_PAGE_ROOMS: pagesBeside(PUBLIC_ORIGIN),
      ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { DEFAULT_REGION: 'AA' } : {}),
    };
    for (const [k, service] of Object.entries(EDGE_UPSTREAMS)) env[k] = urlOf(service);
    // svc-p2p, svc-pay and svc-agents are retired (project-state decision PR #5314 / #5610, tag before-purge-2026-12-25);
    // keep P2P_URL, PAY_URL and AGENTS_URL in EDGE_UPSTREAMS_OFF so they refuse as unwired in every APP_ENV.
    const off = [...new Set(['P2P_URL', 'PAY_URL', 'AGENTS_URL', ...edgeUpstreamsOff(EDGE_UPSTREAMS)])];
    if (off.length) env.EDGE_UPSTREAMS_OFF = off.join(',');
    return env;
  },
});
