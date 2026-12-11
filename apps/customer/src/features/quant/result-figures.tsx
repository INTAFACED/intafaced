import type { QuantBacktestLogLine, QuantBacktestMetrics, QuantCheck, QuantMetric } from '@intafaced/contracts/quant-algo';
import { QUANT_CHANCE_CHECKS } from '@intafaced/contracts/quant-algo';
import { backtestCopy } from './backtest-copy';
import { checkData, checkDetail, logText, type MetricKey, metricGroups, metricView } from './result-words';

export function ChecksTab({ checks }: { checks: readonly QuantCheck[] }) {
  const { t } = backtestCopy.useCopy();
  return (
    <div data-testid="quant-bar-checks">
      <p className="lt-muted">{t('checksIntro')}</p>
      <ul className="quant-checks">
        {checks.map((check) => (
          <li
            key={check.name}
            data-testid={`quant-check-${check.name}`}
            data-status={check.status}
            data-threshold={check.threshold ?? ''}
            {...checkData(check)}
          >
            <h4>{t(`k_${check.name}`)}</h4>
            <p>
              <strong>{t(`s_${check.status}`)}</strong>
            </p>
            <p>{checkDetail(t, check)}</p>
            {check.threshold !== null && (
              <p className="lt-muted">
                {(QUANT_CHANCE_CHECKS as readonly string[]).includes(check.name)
                  ? t('checkPValue', { threshold: check.threshold })
                  : t('checkThreshold', { threshold: check.threshold })}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MetricsTab({ metrics }: { metrics: QuantBacktestMetrics }) {
  const { t } = backtestCopy.useCopy();
  return (
    <div data-testid="quant-bar-metrics">
      <p className="lt-muted">{t('metricsIntro')}</p>
      {metricGroups(metrics).map(([group, figures]) => (
        <section key={group} aria-label={t(group)}>
          <h4>{t(group)}</h4>
          <dl className="quant-bar-totals">
            {Object.entries(figures).map(([key, figure]) => {
              const name = key as MetricKey;
              const view = metricView(t, name, figure as QuantMetric | number);
              return (
                <div key={key} data-testid={`quant-metric-${key}`} data-value={view.value} data-reason={view.reason}>
                  <dt>{t(`m_${name}`)}</dt>
                  <dd lang={view.reason ? undefined : 'zxx'}>{view.text}</dd>
                  <dd className="lt-muted">{t(`m_${name}_help`)}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function LogText({ line }: { line: QuantBacktestLogLine }) {
  const { t } = backtestCopy.useCopy();
  return <>{logText(t, line)}</>;
}
