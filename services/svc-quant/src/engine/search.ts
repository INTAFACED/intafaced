import type { QuantBacktestResult, QuantChanceTogether } from '@intafaced/contracts/quant-algo';
import { QUANT_CHANCE_CHECKS } from '@intafaced/contracts/quant-algo';
import { QUANT_SEARCH_VARIANTS_MAX } from '@intafaced/contracts/quant-backtest-procedures';
import { parseAmount } from '@intafaced/ledger-client/money';
import { QUANT_SEARCH_INVALID, QuantError } from '../errors.js';
import { holm, pText } from './chance.js';

/**
 * The pairs a search tries (J-algo-dev-02 #8): every fast average from its list with every slow one longer than it, in
 * the order the lists give. A list with a repeat, no pair at all, or more pairs than one search may try is refused.
 */
export function searchPairs(grid: { readonly fast: readonly string[]; readonly slow: readonly string[] }) {
  const fast = grid.fast.map((bars) => String(Number(bars)));
  const slow = grid.slow.map((bars) => String(Number(bars)));
  for (const [name, list] of [
    ['fast', fast],
    ['slow', slow],
  ] as const) {
    if (new Set(list).size !== list.length) throw new QuantError(QUANT_SEARCH_INVALID, `search — the ${name} list repeats a bar count`);
  }
  const pairs = fast.flatMap((f) => slow.filter((s) => Number(f) < Number(s)).map((s) => ({ fast: f, slow: s })));
  if (!pairs.length)
    throw new QuantError(QUANT_SEARCH_INVALID, 'search — no fast average is shorter than a slow one, so nothing would run');
  if (pairs.length > QUANT_SEARCH_VARIANTS_MAX) {
    throw new QuantError(
      QUANT_SEARCH_INVALID,
      `search — ${pairs.length} pairs is more than the ${QUANT_SEARCH_VARIANTS_MAX} one search may try`,
    );
  }
  return pairs;
}

/**
 * Runs checked against chance together: each run's p-value is the largest of its chance tests (it is distinguishable
 * only if every test says so), then Holm-corrected for the number of runs. A test that was not made counts as 1.
 */
export function chanceTogether(results: readonly QuantBacktestResult[], maxPValue: string): QuantChanceTogether {
  const pValues = results.map((result) => {
    const tests = result.checks.filter((check) => (QUANT_CHANCE_CHECKS as readonly string[]).includes(check.name));
    return Math.max(...tests.map((check) => Number(check.evidence.pValue ?? '1')));
  });
  const corrected = holm(pValues);
  const limit = parseAmount(maxPValue);
  return {
    maxPValue,
    rows: results.map((result, i) => {
      const holmPValue = pText(corrected[i]!);
      return {
        runId: result.runId,
        strategyId: result.strategyId,
        strategyVersion: result.strategyVersion,
        pValue: pText(pValues[i]!),
        holmPValue,
        distinguishable: parseAmount(holmPValue) <= limit,
      };
    }),
  };
}
