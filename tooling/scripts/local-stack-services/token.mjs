import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/token.json.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'token',
  env: () => ({
    ...c('svc-token', PORTS.token),
    DATABASE_URL: dbUrl('svc_token', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    EMISSIONS_AUTO_TICK: 'false',
    YIELD_JOB_ENABLED: 'false',
    BUYBACK_JOB_ENABLED: 'false',
    EMISSIONS_EPOCH_MS: testValue('EMISSIONS_EPOCH_MS'),
    ...(process.env.LOCAL_STACK_TOKEN_PROPOSER_RULE === 'off' ? {} : { TOKEN_PROPOSER_RULE: testValue('TOKEN_PROPOSER_RULE') }),
    TOKEN_PROPOSAL_LIMIT: testValue('TOKEN_PROPOSAL_LIMIT'),
    ...(process.env.LOCAL_STACK_TOKEN_LAUNCH_TIER === 'off' ? {} : { TOKEN_LAUNCH_MIN_KYC_TIER: testValue('TOKEN_LAUNCH_MIN_KYC_TIER') }),
    ...(process.env.LOCAL_STACK_TOKEN_LAUNCH_REGIONS === 'off'
      ? {}
      : { TOKEN_LAUNCH_RESTRICTED_REGIONS: testValue('TOKEN_LAUNCH_RESTRICTED_REGIONS') }),
    ...(process.env.LOCAL_STACK_TOKEN_VOTE_RULE === 'off' ? {} : { TOKEN_VOTE_RULE: testValue('TOKEN_VOTE_RULE') }),
  }),
});
