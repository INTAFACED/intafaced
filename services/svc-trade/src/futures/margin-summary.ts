import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';

const MISSING_INPUT = 'missing_input' as const;
const HAIRCUT_UNSET_SUMMARY = 'haircut_unset' as const;
const MARGIN_ASSETS_MIXED = 'margin_assets_mixed' as const;
const EQUITY_NOT_POSITIVE = 'equity_not_positive' as const;

export interface MarginSummaryPosition {
  readonly initialMargin: string | null;
  readonly maintenanceMargin: string | null;
  readonly collateral: string | null;
  readonly unrealizedPnl: string | null;
}

export interface MarginSummaryMissing {
  readonly field: string;
  readonly code: typeof MISSING_INPUT | typeof HAIRCUT_UNSET_SUMMARY | typeof MARGIN_ASSETS_MIXED | typeof EQUITY_NOT_POSITIVE;
}

export interface MarginSummary {
  readonly positions: number;
  readonly asset: string | null;
  readonly available: string | null;
  readonly usedMargin: string | null;
  readonly totalInitialMargin: string | null;
  readonly totalMaintenanceMargin: string | null;
  readonly equity: string | null;
  readonly excess: string | null;
  readonly deficit: string | null;
  readonly marginRatio: string | null;
  readonly buyingPower: string | null;
  readonly missing: readonly MarginSummaryMissing[];
}

function sumField(
  positions: readonly MarginSummaryPosition[],
  field: 'initialMargin' | 'maintenanceMargin',
): { readonly value: Amount | null; readonly missing: boolean } {
  if (positions.length === 0) return { value: 0n, missing: false };
  let total = 0n;
  for (const row of positions) {
    const raw = row[field];
    if (raw == null) return { value: null, missing: true };
    total += parseAmount(raw);
  }
  return { value: total, missing: false };
}

function equityOf(positions: readonly MarginSummaryPosition[]): {
  readonly value: Amount | null;
  readonly field: 'collateral' | 'unrealizedPnl' | null;
} {
  if (positions.length === 0) return { value: 0n, field: null };
  let total = 0n;
  for (const row of positions) {
    if (row.collateral == null) return { value: null, field: 'collateral' };
    if (row.unrealizedPnl == null) return { value: null, field: 'unrealizedPnl' };
    total += parseAmount(row.collateral) + parseAmount(row.unrealizedPnl);
  }
  return { value: total, field: null };
}

function usedOf(positions: readonly MarginSummaryPosition[]): Amount | null {
  let total = 0n;
  for (const row of positions) {
    if (row.collateral == null) return null;
    total += parseAmount(row.collateral);
  }
  return total as Amount;
}

export function summarizeMargin(input: {
  readonly positions: readonly MarginSummaryPosition[];
  readonly available: string | null;
  readonly haircutBps: number | null;
  readonly buyingPower: string | null;
  readonly asset?: string | null;
}): MarginSummary {
  const missing: MarginSummaryMissing[] = [];
  const used = usedOf(input.positions);
  const initial = sumField(input.positions, 'initialMargin');
  const maintenance = sumField(input.positions, 'maintenanceMargin');
  const equity = equityOf(input.positions);

  if (initial.missing) missing.push({ field: 'initialMargin', code: MISSING_INPUT });
  if (maintenance.missing) missing.push({ field: 'maintenanceMargin', code: MISSING_INPUT });
  if (equity.field) missing.push({ field: equity.field, code: MISSING_INPUT });

  const totalInitialMargin = initial.value == null ? null : formatAmount(initial.value);
  const totalMaintenanceMargin = maintenance.value == null ? null : formatAmount(maintenance.value);
  const equityText = equity.value == null ? null : formatAmount(equity.value);

  let excess: string | null = null;
  let deficit: string | null = null;
  let marginRatio: string | null = null;
  if (input.positions.length === 0) {
    excess = '0';
    deficit = '0';
    marginRatio = null;
  } else if (equity.value != null && maintenance.value != null) {
    if (equity.value >= maintenance.value) {
      excess = formatAmount((equity.value - maintenance.value) as Amount);
      deficit = '0';
    } else {
      excess = '0';
      deficit = formatAmount((maintenance.value - equity.value) as Amount);
    }
    if (equity.value > 0n) {
      const SCALE = 10n ** 18n;
      const ratio = (maintenance.value * SCALE) / equity.value;
      marginRatio = formatAmount(ratio as Amount);
    } else {
      missing.push({ field: 'marginRatio', code: EQUITY_NOT_POSITIVE });
    }
  }

  if (input.available == null) missing.push({ field: 'available', code: MISSING_INPUT });
  if (used == null) missing.push({ field: 'usedMargin', code: MISSING_INPUT });

  let buyingPower: string | null = null;
  if (input.haircutBps == null) {
    missing.push({ field: 'TRADE_COLLATERAL_HAIRCUT_BPS', code: HAIRCUT_UNSET_SUMMARY });
  } else {
    buyingPower = input.buyingPower;
  }

  return {
    positions: input.positions.length,
    asset: input.asset ?? null,
    available: input.available,
    usedMargin: used == null ? null : formatAmount(used),
    totalInitialMargin,
    totalMaintenanceMargin,
    equity: equityText,
    excess,
    deficit,
    marginRatio,
    buyingPower,
    missing,
  };
}

export function mixedAssetSummary(positions: number): MarginSummary {
  return {
    positions,
    asset: null,
    available: null,
    usedMargin: null,
    totalInitialMargin: null,
    totalMaintenanceMargin: null,
    equity: null,
    excess: null,
    deficit: null,
    marginRatio: null,
    buyingPower: null,
    missing: [{ field: 'asset', code: MARGIN_ASSETS_MIXED }],
  };
}
