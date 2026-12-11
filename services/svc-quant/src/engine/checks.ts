import type { QuantBacktestResult, QuantCheck, QuantCheckThresholds, QuantMetric, QuantSampleSection } from '@intafaced/contracts';
import { QUANT_BAR_SIZES } from '@intafaced/contracts/quant-algo';
import { formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { percent } from './metrics.js';
import { barReturns, controlPValue, deflatedSharpe, pText, ratioText, sharpeStats } from './chance.js';

type Sections = { readonly inSample: QuantSampleSection; readonly outOfSample: QuantSampleSection };
type Checked = Pick<QuantBacktestResult, 'totals' | 'variantCount' | 'coverage' | 'equity' | 'controls' | 'stressRun' | 'nextOpenRun'> & {
  /** Undefined: the run was stored before the sensitivity run existed. */
  readonly offsetRun?: QuantBacktestResult['offsetRun'];
};

const abs = (value: Amount) => (value < 0n ? -value : value);

/** A measured figure against a threshold: warning above it, clear at or under it, not set while the owner left it blank. */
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

/** The run's whole-window return in percent of the starting cash. */
export function returnOf(totals: QuantBacktestResult['totals']): QuantMetric {
  const start = parseAmount(totals.startCash);
  return percent(sub(parseAmount(totals.endEquity), start), start);
}

/**
 * Every check on a result (ENGINE BT-9), from what the run stored and the owner's thresholds as they stood when it
 * finished. All ten are always listed. The engine reads closed bars only and a stored run is never rewritten, so
 * look-ahead and repainting are ruled out by construction; a test in engine.test.ts holds the look-ahead canary.
 */
export function checksOf(
  result: Checked,
  sections: Sections | null,
  thresholds: QuantCheckThresholds & { readonly maxPValue: string | null },
): QuantCheck[] {
  const checks: QuantCheck[] = [];

  // Overfitting: how far the out-of-sample return falls below the in-sample one, in percentage points.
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

  // Overfitting: many variants tried makes a good-looking one more likely to be luck.
  if (result.variantCount === null) checks.push(notApplicable('variant_count', 'not_counted', thresholds.maxVariants));
  else {
    checks.push(
      judged('variant_count', parseAmount(String(result.variantCount)), thresholds.maxVariants, { variants: String(result.variantCount) }),
    );
  }

  // Sensitivity: the same run started one bar later. A large move means the result leans on its first bar.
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

  // Bars: time bars built from the exchange's own trades; a bar size outside the standard time sizes warns.
  const standard = (QUANT_BAR_SIZES as readonly string[]).includes(result.coverage.barSize);
  checks.push({
    name: 'bar_type',
    status: standard ? 'clear' : 'warning',
    threshold: null,
    evidence: { barSize: result.coverage.barSize, kind: standard ? 'time' : 'non_standard' },
  });
  checks.push({ name: 'look_ahead', status: 'by_construction', threshold: null, evidence: { rule: 'closed_bars_only' } });
  checks.push({ name: 'repainting', status: 'by_construction', threshold: null, evidence: { rule: 'stored_run_immutable' } });
  checks.push(...chanceChecksOf(result, thresholds.maxPValue));
  return checks;
}

/**
 * The tests of a result against chance (J-algo-dev-02 #8), each judged by its p-value against the owner's maximum, and
 * the inside-bar fill notice (#9). The Sharpe is deflated for every trial the account made of this strategy on this
 * symbol and bar size; the controls and the late, costly run were made with the run and stored with it.
 */
function chanceChecksOf(result: Checked, maxPValue: string | null): QuantCheck[] {
  const checks: QuantCheck[] = [];
  const trials = result.variantCount ?? 1;
  const stats = sharpeStats(barReturns(result.totals.startCash, result.equity));
  if (!stats) {
    checks.push(
      judged('deflated_sharpe', parseAmount('1'), maxPValue, {
        trials: String(trials),
        rawSharpe: null,
        expectedMaxSharpe: null,
        deflatedSharpe: null,
        pValue: pText(1),
      }),
    );
  } else {
    const deflated = deflatedSharpe(stats, trials);
    checks.push(
      judged('deflated_sharpe', parseAmount(pText(deflated.pValue)), maxPValue, {
        trials: String(trials),
        bars: String(stats.bars),
        rawSharpe: ratioText(deflated.rawSharpe),
        expectedMaxSharpe: ratioText(deflated.expectedMaxSharpe),
        deflatedSharpe: ratioText(deflated.deflatedSharpe),
        pValue: pText(deflated.pValue),
      }),
    );
  }
  const own = returnOf(result.totals).value;
  const controls = result.controls;
  const stress = result.stressRun;
  if (!controls) {
    checks.push(notApplicable('random_control', 'not_run', maxPValue));
    checks.push(notApplicable('late_and_costly', 'not_run', maxPValue));
  } else {
    const asGood = (figure: string | null) =>
      String(controls.returnPercents.filter((c) => figure === null || c === null || parseAmount(c) >= parseAmount(figure)).length);
    const ownP = pText(controlPValue(own, controls.returnPercents));
    checks.push(
      judged('random_control', parseAmount(ownP), maxPValue, {
        controls: String(controls.runs),
        seed: controls.seed,
        returnPercent: own,
        medianControlReturnPercent: controls.medianReturnPercent,
        controlsAsGood: asGood(own),
        pValue: ownP,
      }),
    );
    if (!stress) checks.push(notApplicable('late_and_costly', 'not_run', maxPValue));
    else {
      const stressP = pText(controlPValue(stress.returnPercent.value, controls.returnPercents));
      checks.push(
        judged('late_and_costly', parseAmount(stressP), maxPValue, {
          delayBars: String(stress.delayBars),
          feeBps: String(stress.feeBps),
          slippageBps: stress.slippageBps,
          returnPercent: own,
          stressedReturnPercent: stress.returnPercent.value,
          controlsAsGood: asGood(stress.returnPercent.value),
          pValue: stressP,
        }),
      );
    }
  }
  const nextOpen = result.nextOpenRun;
  if (!nextOpen) checks.push(notApplicable('inside_bar_fills', 'not_run', null));
  else {
    checks.push({
      name: 'inside_bar_fills',
      status: nextOpen.insideBarFills > 0 ? 'warning' : 'clear',
      threshold: null,
      evidence: {
        insideBarFills: String(nextOpen.insideBarFills),
        returnPercent: own,
        nextOpenReturnPercent: nextOpen.returnPercent.value,
      },
    });
  }
  return checks;
}
