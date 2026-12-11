import { loadProfile } from '../owner-settings.mjs';
import { CHAIN_HOST, CHAIN_PORTS, TEST_CHAIN_ID } from '../local-test-facts.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/campaigns.json.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, testChain }) => ({
  name: 'campaigns',
  env: () => ({
    ...c('svc-campaigns', PORTS.campaigns),
    DATABASE_URL: dbUrl('svc_campaigns', secrets),
    CAMPAIGNS_PLATFORM_TIME_ZONE: 'UTC',
    TEST_AGE_DOOR: 'on',
    IDENTITY_URL: urlOf('identity'),
    LEDGER_URL: urlOf('ledger'),
    TRADE_URL: urlOf('trade'),
    PROTOCOL_URL: urlOf('protocol'),
    CAMPAIGNS_RECONCILE_AFTER_SECONDS: '5',
    CAMPAIGNS_ROLLBACK_WINDOW_SECONDS: '86400',
    CAMPAIGNS_RULE_DEPTH_LIMIT: '4',
    CAMPAIGNS_RULE_SIZE_LIMIT: '20',
    CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ACCOUNT: '20',
    CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ADDRESS: '500',
    CAMPAIGNS_VOUCHER_ATTEMPT_WINDOW_SECONDS: '3600',
    ...(process.env.LOCAL_STACK_CAMPAIGNS_CODE_BATCH_MAX === 'off' ? {} : { CAMPAIGNS_CODE_BATCH_MAX: '5' }),
    CAMPAIGNS_EXPORT_LINK_SECONDS: '20',
    ...(process.env.LOCAL_STACK_CAMPAIGNS_RISK_THRESHOLD === 'off' ? {} : { CAMPAIGNS_RISK_SIGNAL_THRESHOLD: '2' }),
    ...(process.env.LOCAL_STACK_CAMPAIGNS_APPEAL_WINDOW === 'off' ? {} : { CAMPAIGNS_RISK_APPEAL_WINDOW_SECONDS: '900' }),
    ...rewardPayer(testChain?.()),
    CAMPAIGNS_REWARD_CEILING_PER_CAMPAIGN: testValue('CAMPAIGNS_REWARD_CEILING_PER_CAMPAIGN'),
    CAMPAIGNS_REWARD_CEILING_TOTAL: testValue('CAMPAIGNS_REWARD_CEILING_TOTAL'),
  }),
});

function rewardPayer(chain) {
  if (!chain?.usdToken) return {};
  return {
    CAMPAIGNS_REWARD_PAY_WALLET: testValue('CAMPAIGNS_REWARD_PAY_WALLET'),
    CAMPAIGNS_REWARD_PAY_INTERVAL_MS: testValue('CAMPAIGNS_REWARD_PAY_INTERVAL_MS'),
    CAMPAIGNS_TEST_CHAIN_RPC_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.anvil}`,
    CAMPAIGNS_TEST_CHAIN_TOKEN: chain.usdToken,
    CAMPAIGNS_TEST_CHAIN_TOKEN_DECIMALS: '6',
    CAMPAIGNS_TEST_CHAIN_ID: String(TEST_CHAIN_ID),
  };
}
