import path from 'node:path';
import { profileEnvFor } from '../owner-settings.mjs';
import { edgeUpstreamsOff } from '../local-stack-profile.mjs';

export default ({
  c,
  secrets,
  urlOf,
  PORTS,
  P,
  UNUSED,
  CUSTOMER_ORIGIN,
  CUSTOMER_LOCALHOST_ORIGIN,
  PUBLIC_ORIGIN,
  INVITATION_ORIGIN,
  EDGE_UPSTREAMS,
  EDGE_ABSENT,
}) => ({
  name: 'edge',
  env: () => {
    const shared = c('svc-edge', PORTS.edge);
    delete shared.EDGE_PRINCIPAL_PUBLIC_KEY;
    delete shared.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS;
    const env = {
      ...shared,
      // Asymmetric principal signing: held by svc-edge alone, never given to receivers.
      EDGE_PRINCIPAL_PRIVATE_KEY: secrets.edgePrincipalPrivateKey,
      // Required with the signing key, no default. LOCAL TEST value, never an owner decision.
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
      IDENTITY_OWNERSHIP_SECRET: secrets.edgeAuthority,
      EDGE_ALLOWED_ORIGINS: `${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN},${INVITATION_ORIGIN}`,
      EDGE_RATE_LIMIT_ENABLED: 'true',
      EDGE_RATE_LIMIT_MAX: '6000',
      EDGE_RATE_LIMIT_WINDOW_MS: '60000',
      EDGE_BODY_LIMIT_BYTES: process.env.LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS === 'test' ? '14680064' : '1048576',
      ...(PUBLIC_ORIGIN ? { EDGE_TRUST_PROXY: '127.0.0.1' } : {}),
      ...profileEnvFor('edge', 'dev'),
      EDGE_SANDBOX_HOSTS: `localhost:${PORTS.edge}`,
      EDGE_KILL_STATE_PATH: path.join(P.data, 'edge-kill-state.json'),
      EDGE_COMPLIANCE_QUEUE_PATH: path.join(P.data, 'edge-compliance-queue.json'),
      EDGE_RECONCILE_LAST_PATH: path.join(P.data, 'edge-reconcile-last.json'),
      WS_STATUS_URL: urlOf('ws'),
      WS_STATUS_READ_SECRET: secrets.wsStatusRead,
      ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { DEFAULT_REGION: 'AA' } : {}),
    };
    for (const [k, service] of Object.entries(EDGE_UPSTREAMS)) env[k] = urlOf(service);
    for (const k of Object.keys(EDGE_ABSENT)) env[k] = UNUSED;
    const off = edgeUpstreamsOff(EDGE_UPSTREAMS);
    if (off.length) env.EDGE_UPSTREAMS_OFF = off.join(',');
    if (off.includes('MATCHING_URL')) delete env.MATCHING_URL;
    return env;
  },
});
