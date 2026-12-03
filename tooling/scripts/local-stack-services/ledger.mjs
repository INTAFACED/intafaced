import { startCustodyLayer } from '../local-test-state.mjs';
import { STATEMENT_RAILS, railStatementEnv } from '../local-test-rail-statements.mjs';

/**
 * The outside-balance snapshot svc-ledger reads (LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL, an owner value). Unset by default, so an
 * outside-balance control shows its outside side unset (J-ops-console-07 #3). `LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT=unreachable`
 * on a start or restart points it at a closed local port, so a run shows ERROR when its outside source cannot be read
 * (J-ops-console-07 #5). LOCAL TEST only, not an owner decision.
 */
function outsideSnapshot() {
  const asked = process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'unreachable') return { LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL: 'http://127.0.0.1:9/local-test-outside-snapshot' };
  throw new Error(`LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT is "${asked}"; leave it unset for no snapshot, or set it to unreachable.`);
}

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'ledger',
  // The Rust binary (crates/svc-ledger), built by the stack (ensureRustBinaries); it applies its own migrations
  // (`svc-ledger migrate`).
  rust: true,
  env: () => {
    const shared = c('svc-ledger', PORTS.ledger);
    for (const key of [
      'EDGE_PRINCIPAL_SECRET',
      'EDGE_PRINCIPAL_PUBLIC_KEY',
      'EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS',
      'EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS',
    ])
      delete shared[key];
    return {
      ...shared,
      DATABASE_URL: dbUrl('svc_ledger', secrets),
      LEDGER_POSTING_ENABLED: 'true',
      // The stack's one custody switch (startCustodyLayer): on for the journeys marked Later (OWNER 226 keeps it built,
      // switched off at launch); `LOCAL_STACK_CUSTODY_LAYER=off` on a start runs it as launch does (the beta, #11019).
      LEDGER_CUSTODY_LAYER: startCustodyLayer(),
      // LOCAL TEST bound, not an owner decision: this process's clock may drift this far from the database's before a post
      // refuses, and a joint-restore cut-off must be this far past before the ledger fixes its position as of it.
      LEDGER_CLOCK_SKEW_BOUND_MS: '1000',
      // Required, no default. LOCAL TEST value chosen for this stack only, not an owner decision.
      RECONCILE_CRON_MINUTES: '60',
      // Asset registry edits consume a founder approval from identity; without it they refuse identity_unwired.
      IDENTITY_URL: urlOf('identity'),
      ...outsideSnapshot(),
      // LOCAL TEST: each rail whose stand-in keeps its own records answers for its boundary from those records
      // (local-test-rail-statements.mjs), so a per-rail outside control compares rail:<rail> with the rail's own word.
      // Rail local-test is the TEST mint and has none.
      ...Object.fromEntries(STATEMENT_RAILS.map((rail) => [railStatementEnv(rail), `${urlOf('rail-statements')}/statement`])),
      // LOCAL TEST: the TEST venue and TEST partner report their side of our own records from their own lines
      // (local-test-own-reports.mjs), so a report control compares the ledger with what each of them said (J-ops-console-07 #4).
      LEDGER_RECONCILE_REPORT_VENUE_URL: `${urlOf('rail-statements')}/report`,
      LEDGER_RECONCILE_REPORT_PARTNER_URL: `${urlOf('rail-statements')}/report`,
      // LOCAL TEST: crypto-native's open items are the custody deposits svc-pay holds open, read over its signed door.
      LEDGER_RECONCILE_OPEN_ITEMS_CRYPTO_NATIVE_URL: `${urlOf('pay')}/internal/custody/open-items`,
    };
  },
});
