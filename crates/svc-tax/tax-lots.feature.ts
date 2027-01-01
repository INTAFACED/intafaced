export default {
  name: 'Tax lots',
  called: ['fifo', 'lifo', 'cost basis', 'capital gains', 'tax pack', 'year pack', 'lot method'],
  for: 'Matches each sale with what was bought, by the method the person chose, and packs the year.',
  never: ['A sale without a known cost is said, never taken as zero.', 'Moving between own places is no sale.'],
  note: 'The tax report people download (`tax-report.feature.ts`) finds its purchases itself and doesn’t come from here.',
  reads: ['result', 'transfer'],
  changes: ['result'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['crates/svc-tax/src', 'packages/contracts/src/tax-procedures.ts'],
  marks: ['TAX_LOT_BOOK', 'TAX_EXPORT_PACK'],
  proof: ['crates/svc-tax/tests/lot_engine.rs', 'crates/svc-tax/tests/year_pack.rs', 'crates/svc-tax/tests/own_moves.rs'],
};
