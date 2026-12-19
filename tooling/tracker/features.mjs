/** @typedef {'done'|'wip'|'ready'|'socket'} DeclaredStatus */

/**
 * @param {string} id
 * @param {string} title
 * @param {object} opts
 */
function f(id, title, opts) {
  return {
    id,
    title,
    module: opts.module,
    phase: opts.phase,
    plane: opts.plane ?? 'F',
    status: opts.status ?? 'ready',
    dependsOn: opts.dependsOn ?? [],
    owner: opts.owner ?? null,
    note: opts.note ?? null,
    requires: opts.requires ?? [],
  };
}

export const FEATURES = [
  f('connect.data-lake', 'Unified data lake — normalised ticks, books and fills to a time-series store (§27)', {
    module: 'trade',
    phase: '2',
    plane: 'B',
    status: 'done',
    owner: 'Phantom-X-007',
    dependsOn: ['venue.aggregation'],
    requires: [
      'packages/connect-data-lake/src/data-lake-stage1.ts',
      'packages/connect-data-lake/src/capture-policy.ts',
      'packages/connect-data-lake/src/capture-lake-consumer.ts',
      'packages/connect-data-lake/src/persistence-sink.ts',
      'packages/connect-data-lake/src/tick-fill-normalisation-pipeline.ts',
      'packages/venue-adapter/src/fabric/capture-lake.ts',
    ],
    note:
      '**Done 2026-08-22:** Fleet TSDB schema + svc-edge CONNECT_DATA_LAKE_* wiring; tick/fill normalisation pipeline; retention owner env pass-through. ' +
      'Measured rows INSERT when owner env complete; absent holes never synthetic quiet markets.',
  }),
  f('launch.token-factory', 'ERC-20 deploy from audited templates', {
    owner: 'shehzad002',
    module: 'launch',
    phase: '5',
    plane: 'B',
    status: 'done',
    dependsOn: [],
    requires: ['services/svc-protocol/src/launch/token-factory-onchain.test.ts', 'services/svc-protocol/contracts/launch'],
    note:
      '**D26-P1-L1 Done 2026-08-21:** token factory mounted (`mount-vs-tracker.ts`); CREATE2 launch proven on chain. ' +
      'status + predictTokenAddress + buildTokenDeployment + tokenInfo; unsigned calldata only. ' +
      'Class X residual: template not audited; live factory Nitro RPC. ' +
      '2026-11-19: the four launch calls were deleted, nothing called them (project-state#3292); the contract and its on-chain proof remain.',
  }),
  f('quant.studio', 'Strategy Studio — no-code builder, mandatory risk blocks (§29)', {
    module: 'quant',
    phase: '5',
    plane: 'B',
    status: 'done',
    owner: 'Phantom-X-007',
    dependsOn: ['connect.data-lake'],
    requires: [
      'packages/quant-honesty/src/quant-honesty.ts',
      'packages/quant-honesty/src/quant-studio-mount-vs-tracker.ts',
      'services/svc-quant/src/studio/save.ts',
      'services/svc-quant/src/studio/store.ts',
    ],
    note:
      '**Done 2026-08-23:** no-code studio.save in svc-quant — mandatory risk block (maxDrawdown / maxNotional / kill decimal strings); missing block refuses quant.studio_risk_block_required. ' +
      'Persist in process memory (no DATABASE_URL; not a second money book). Compiled blocks run via existing sandbox.run isolate. Shell /quant/studio. ' +
      'RESIDUAL: sandbox-escape test suite — not invented here.',
  }),
  f('socket.dex-fee-source', 'Authoritative per-venue fee and settlement schedule', {
    module: 'dex',
    phase: '5',
    plane: 'P',
    status: 'done',
    owner: 'shehzad002',
    dependsOn: ['dex.quote-router'],
    requires: ['crates/svc-dex/src/env.rs', 'crates/svc-dex/tests/boot.rs'],
    note:
      '**Done 2026-08-22:** S-I3 paired DEX_CLOB_FEE_BPS + DEX_CLOB_SETTLEMENT_COST compose pass-through; refuse when one-sided. ' +
      'Residuals: internal-book fee not sourced from svc-trade; CLOB quote path projection not eth_call.',
  }),
];
