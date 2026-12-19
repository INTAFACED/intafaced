import { startCustodyLayer } from '../local-test-state.mjs';
import path from 'node:path';

export default ({ c, urlOf, PORTS, P, localOperatorIds, PLACEHOLDER_OPERATOR_IDS }) => ({
  name: 'matching',
  rust: true,
  env: () => ({
    ...c('svc-matching', PORTS.matching),
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    MATCHING_SNAPSHOT_EVERY: '0',
    MATCHING_JOURNAL_PATH: path.join(P.data, 'matching', 'engine_journal.ndjson'),
    IDENTITY_URL: urlOf('identity'),
    LEDGER_URL: urlOf('ledger'),
    MATCHING_OPERATOR_IDS: localOperatorIds() || PLACEHOLDER_OPERATOR_IDS,
  }),
});
