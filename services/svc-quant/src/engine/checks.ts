import type { QuantBacktestResult, QuantCheck, QuantCheckThresholds, QuantMetric, QuantSampleSection } from '@intafaced/contracts';
import { QUANT_BAR_SIZES } from '@intafaced/contracts/quant-algo';
import { formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { percent } from './metrics.js';

type Sections = { readonly inSample: QuantSampleSection; readonly outOfSample: QuantSampleSection };
type Checked = Pick<QuantBacktestResult, 'totals' | 'variantCount' | 'coverage'> & {
  readonly offsetRun?: QuantBacktestResult['offsetRun'];
};

const abs = (value: Amount) => (value < 0n ? -value : value);

function judged(name: QuantCheck['name'], figure: Amount, threshold: string | null, evidence: QuantCheck['evidence']): QuantCheck {
  if (threshold === null) return { name, status: 'not_set', threshold, evidence };
  return { name, status: figure > parseAmount(threshold) ? 'warning' : 'clear', threshold, evidence };
}

const notApplicable = (name: QuantCheck['name'], reason: string, threshold: string | null): QuantCheck => ({
  name,
  status: 'not_applicable',
  threshold,
  evidence: { reason },
});

export function returnOf(totals: QuantBacktestResult['totals']): QuantMetric {
  const start = parseAmount(totals.startCash);
  return percent(sub(parseAmount(totals.endEquity), start), start);
}

export function checksOf(result: Checked, sections: Sections | null, thresholds: QuantCheckThresholds): QuantCheck[] {
  const checks: QuantCheck[] = [];

  const isReturn = sections?.inSample.returnPercent.value ?? null;
  const oosReturn = sections?.outOfSample.returnPercent.value ?? null;
  if (!sections) checks.push(notApplicable('sample_gap', 'not_split', thresholds.maxSampleGapPercent));
  else if (isReturn === null || oosReturn === null) {
    checks.push(notApplicable('sample_gap', 'section_undefined', thresholds.maxSampleGapPercent));
  } else {
    const gap = sub(parseAmount(isReturn), parseAmount(oosReturn));
    checks.push(
      judged('sample_gap', gap, thresholds.maxSampleGapPercent, {
        inSampleReturnPercent: isReturn,
        outOfSampleReturnPercent: oosReturn,
        gapPercent: formatAmount(gap),
      }),
    );
  }

  if (result.variantCount === null) checks.push(notApplicable('variant_count', 'not_counted', thresholds.maxVariants));
  else {
    checks.push(
      judged('variant_count', parseAmount(String(result.variantCount)), thresholds.maxVariants, { variants: String(result.variantCount) }),
    );
  }

  const base = returnOf(result.totals).value;
  const offset = result.offsetRun?.returnPercent.value ?? null;
  if (result.offsetRun === undefined) checks.push(notApplicable('bar_offset', 'not_run', thresholds.maxOffsetShiftPercent));
  else if (result.offsetRun === null) checks.push(notApplicable('bar_offset', 'too_few_bars', thresholds.maxOffsetShiftPercent));
  else if (base === null || offset === null) checks.push(notApplicable('bar_offset', 'return_undefined', thresholds.maxOffsetShiftPercent));
  else {
    const shift = abs(sub(parseAmount(base), parseAmount(offset)));
    checks.push(
      judged('bar_offset', shift, thresholds.maxOffsetShiftPercent, {
        returnPercent: base,
        offsetFrom: result.offsetRun.from,
        offsetReturnPercent: offset,
        shiftPercent: formatAmount(shift),
      }),
    );
  }

  const standard = (QUANT_BAR_SIZES as readonly string[]).includes(result.coverage.barSize);
  checks.push({
    name: 'bar_type',
    status: standard ? 'clear' : 'warning',
    threshold: null,
    evidence: { barSize: result.coverage.barSize, kind: standard ? 'time' : 'non_standard' },
  });
  checks.push({ name: 'look_ahead', status: 'by_construction', threshold: null, evidence: { rule: 'closed_bars_only' } });
  checks.push({ name: 'repainting', status: 'by_construction', threshold: null, evidence: { rule: 'stored_run_immutable' } });
  return checks;
}
