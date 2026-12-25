import { profileOff } from '../local-stack-profile.mjs';
import { STATEMENT_RAILS, railStatementEnv } from '../local-test-rail-statements.mjs';

function outsideSnapshot() {
  const asked = process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'unreachable') return { LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL: 'http://127.0.0.1:9/local-test-outside-snapshot' };
  throw new Error(`LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT is "${asked}"; leave it unset for no snapshot, or set it to unreachable.`);
}

const fastRecon = (env = process.env) => env.LOCAL_STACK_FAST_RECON === '1' && env.LOCAL_STACK_PG_DURABLE !== '1';

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'ledger',
  rust: true,
  env: () => ({
    ...c('svc-ledger', PORTS.ledger),
    DATABASE_URL: dbUrl('svc_ledger', secrets),
    LEDGER_POSTING_ENABLED: 'true',
    LEDGER_CLOCK_SKEW_BOUND_MS: '1000',
    RECONCILE_CRON_MINUTES: '60',
    ...(fastRecon() ? { LEDGER_RECON_EVALUATION_SETTLE_SECONDS: '1' } : {}),
    IDENTITY_URL: urlOf('identity'),
    ...outsideSnapshot(),
    ...(!profileOff('rail-statements') && {
      ...Object.fromEntries(STATEMENT_RAILS.map((rail) => [railStatementEnv(rail), `${urlOf('rail-statements')}/statement`])),
      LEDGER_RECONCILE_REPORT_VENUE_URL: `${urlOf('rail-statements')}/report`,
      LEDGER_RECONCILE_REPORT_PARTNER_URL: `${urlOf('rail-statements')}/report`,
    }),
    LEDGER_RECONCILE_OPEN_ITEMS_CRYPTO_NATIVE_URL: `${urlOf('pay')}/internal/custody/open-items`,
  }),
});
