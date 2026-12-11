import {
  QUANT_CHANCE_CHECKS,
  type QuantBacktestLogLine,
  type QuantBacktestMetrics,
  type QuantCheck,
  type QuantMetric,
} from '@intafaced/contracts/quant-algo';
import type { ApiResult } from '../../shared/api';
import type { backtestCopy } from './backtest-copy';

type BacktestT = ReturnType<typeof backtestCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export const utcText = (iso: string) => iso.slice(0, 16).replace('T', ' ');

export type MetricKey = keyof QuantBacktestMetrics['returns'] | keyof QuantBacktestMetrics['risk'] | keyof QuantBacktestMetrics['trades'];
const REASONS = ['no_trades', 'no_winning_trades', 'no_losing_trades', 'too_few_equity_points', 'zero_base'] as const;

const NOT_CHECKED = ['not_split', 'section_undefined', 'not_counted', 'too_few_bars', 'return_undefined', 'not_run'] as const;

export function checkDetail(t: BacktestT, check: QuantCheck): string {
  const figure = (name: string) => check.evidence[name] ?? t('notSet');
  if (check.status === 'not_applicable') {
    const reason = check.evidence.reason ?? '';
    return (NOT_CHECKED as readonly string[]).includes(reason)
      ? t(`na_${reason as (typeof NOT_CHECKED)[number]}`)
      : t('na_other', { reason });
  }
  switch (check.name) {
    case 'sample_gap':
      return t('d_sample_gap', {
        inSample: figure('inSampleReturnPercent'),
        outOfSample: figure('outOfSampleReturnPercent'),
        gap: figure('gapPercent'),
      });
    case 'variant_count':
      return t('d_variant_count', { variants: figure('variants') });
    case 'bar_offset':
      return t('d_bar_offset', {
        base: figure('returnPercent'),
        from: check.evidence.offsetFrom ? utcText(check.evidence.offsetFrom) : t('notSet'),
        offset: figure('offsetReturnPercent'),
        shift: figure('shiftPercent'),
      });
    case 'bar_type':
      return check.evidence.kind === 'time'
        ? t('d_bar_type', { barSize: figure('barSize') })
        : t('d_bar_type_other', { barSize: figure('barSize') });
    case 'look_ahead':
      return t('d_look_ahead');
    case 'repainting':
      return t('d_repainting');
    case 'deflated_sharpe':
      return check.evidence.rawSharpe === null
        ? t('d_deflated_sharpe_flat', { trials: figure('trials'), p: figure('pValue') })
        : t('d_deflated_sharpe', {
            raw: figure('rawSharpe'),
            trials: figure('trials'),
            benchmark: figure('expectedMaxSharpe'),
            deflated: figure('deflatedSharpe'),
            p: figure('pValue'),
          });
    case 'random_control':
      return t('d_random_control', {
        controls: figure('controls'),
        median: figure('medianControlReturnPercent'),
        own: figure('returnPercent'),
        asGood: figure('controlsAsGood'),
        p: figure('pValue'),
      });
    case 'late_and_costly':
      return t('d_late_and_costly', {
        delay: figure('delayBars'),
        fee: figure('feeBps'),
        slippage: figure('slippageBps'),
        stressed: figure('stressedReturnPercent'),
        own: figure('returnPercent'),
        asGood: figure('controlsAsGood'),
        p: figure('pValue'),
      });
    case 'inside_bar_fills':
      return check.evidence.insideBarFills === '0'
        ? t('d_inside_bar_fills_none')
        : t('d_inside_bar_fills', {
            fills: figure('insideBarFills'),
            nextOpen: figure('nextOpenReturnPercent'),
            own: figure('returnPercent'),
          });
  }
}

const CHANCE = new Set<string>(QUANT_CHANCE_CHECKS);

/** A check's threshold in words: a chance test fails above its p-value (J-algo-dev-02 #8); the others warn above theirs. */
export function thresholdText(t: BacktestT, check: QuantCheck & { threshold: string }): string {
  return CHANCE.has(check.name) ? t('checkPValue', { threshold: check.threshold }) : t('checkThreshold', { threshold: check.threshold });
}

export function checkData(check: QuantCheck): Record<string, string> {
  return Object.fromEntries(Object.entries(check.evidence).map(([name, value]) => [`data-${name.toLowerCase()}`, value ?? '']));
}

export function metricGroups(metrics: QuantBacktestMetrics) {
  return [
    ['groupReturns', metrics.returns],
    ['groupRisk', metrics.risk],
    ['groupTrades', metrics.trades],
  ] as const;
}

export function metricView(t: BacktestT, key: MetricKey, value: QuantMetric | number) {
  const reasonText = (reason: string) =>
    reason === 'quant.risk_free_unset'
      ? t('r_risk_free_unset')
      : (REASONS as readonly string[]).includes(reason)
        ? t(`r_${reason as (typeof REASONS)[number]}`)
        : t('r_other', { reason });
  if (typeof value === 'number') return { text: String(value), value: String(value), reason: '' };
  if (value.value === null) return { text: reasonText(value.reason ?? ''), value: '', reason: value.reason ?? '' };
  const text = key === 'averageHoldingMs' ? String(Math.floor(Number(value.value) / 1_000)) : value.value;
  return { text, value: value.value, reason: '' };
}

const LOG_WORDS = new Set([
  'buy',
  'sell',
  'signal',
  'stop_loss',
  'take_profit',
  'venue_close',
  'close_out',
  'margin_call',
  'insufficient_cash',
  'no_size',
  'unfilled_at_window_end',
  'reduce_only',
  'long_only',
  'averages_over_traded_bars',
  'stop_loss_first',
  'take_profit_without_slippage',
  'venue_close_before_exits',
  'margin_level_at_bar_low',
  'loss_beyond_margin',
  'equity_stop_at_bar_low',
  'open_position_marked_at_last_close',
  'risk_limits_not_simulated',
]);

export function logText(t: BacktestT, line: QuantBacktestLogLine): string {
  const readable = Object.fromEntries(
    Object.entries(line.values).map(([key, value]) => [key, LOG_WORDS.has(value) ? t(value as 'buy') : value]),
  ) as typeof line.values;
  return t(`log_${line.code}` as Parameters<BacktestT>[0], readable);
}

export function quantCode(failure: Failed): string | null {
  if (failure.code?.startsWith('quant.')) return failure.code;
  const first = /^(quant\.[a-z_]+)\b/.exec(failure.message.trim());
  return first ? first[1]! : null;
}

export function publicRefusal(failure: Failed): 'publicNotFound' | 'publicBusy' | null {
  const code = quantCode(failure);
  if (code === 'quant.share_not_found') return 'publicNotFound';
  if (code === 'quant.share_rate_limited') return 'publicBusy';
  return null;
}

export const TOTAL_KEYS = {
  startCash: 'cash',
  gross: 'gross',
  fees: 'fees',
  slippage: 'slippageTotal',
  net: 'net',
  endEquity: 'endEquity',
  openQty: 'openQty',
} as const;
