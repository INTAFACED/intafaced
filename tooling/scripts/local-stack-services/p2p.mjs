import path from 'node:path';
import { startCustodyLayer } from '../local-test-state.mjs';
import { profileEnvFor } from '../owner-settings.mjs';

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, testChain }) => ({
  name: 'p2p',
  env: () => ({
    ...c('svc-p2p', PORTS.p2p),
    DATABASE_URL: dbUrl('svc_p2p', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    ...(process.env.LOCAL_STACK_P2P_KEY_STORE === 'off' ? {} : { LOCAL_TEST_KMS: '1', LOCAL_TEST_KMS_DIR: path.join(STATE, 'p2p-kms') }),
    ...(process.env.LOCAL_STACK_P2P_REFERENCE_FEED === 'on'
      ? { LOCAL_TEST_P2P_REFERENCE_PRICES: JSON.stringify({ 'USDT/EUR': '0.92' }) }
      : {}),
    LOCAL_TEST_P2P_REFERENCE_DOOR: 'on',
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    TEST_AGE_DOOR: 'on',
    P2P_FEE_BPS: '0',
    P2P_ESCROW_DEADLINE_SECONDS: '120',
    P2P_PAYMENT_DEADLINE_SECONDS: '180',
    P2P_RELEASE_DEADLINE_SECONDS: '1800',
    P2P_DISPUTE_SLA_SECONDS: '604800',
    P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
    P2P_SWEEP_INTERVAL_SECONDS: '30',
    P2P_INSTRUMENT_RETENTION_DAYS: '90',
    PROTOCOL_URL: urlOf('protocol'),
    ...(testChain?.()?.usdToken
      ? {
          P2P_CONTRACT_ESCROW_TOKENS: JSON.stringify({ USDT: { address: testChain().usdToken, decimals: 6 } }),
          P2P_CONTRACT_ESCROW_DISPUTE_WINDOW_SECONDS: '120',
        }
      : {}),
    ...profileEnvFor('p2p', 'dev'),
  }),
});
