import { fmtAmount, fmtPct } from '../../../../data/format';
import { LoadGate } from './HistoryTab';
import { useMarginSummary } from './data';
import type { MarginSummary } from './api';
import { metricsCopy } from './metrics-copy';

type T = ReturnType<typeof metricsCopy.useCopy>['t'];

const KNOWN_INPUTS = ['available', 'usedMargin', 'maintenanceMargin', 'initialMargin', 'collateral', 'unrealizedPnl'] as const;
type KnownInput = (typeof KNOWN_INPUTS)[number];

function blankReasons(summary: MarginSummary): { mixed: boolean; equityNotPositive: boolean; inputs: (KnownInput | 'other')[] } {
  const codes = new Set(summary.missing.map((m) => m.code));
  const inputs = [
    ...new Set(
      summary.missing
        .filter((m) => m.code === 'missing_input')
        .map((m) => ((KNOWN_INPUTS as readonly string[]).includes(m.field) ? (m.field as KnownInput) : ('other' as const))),
    ),
  ];
  return { mixed: codes.has('margin_assets_mixed'), equityNotPositive: codes.has('equity_not_positive'), inputs };
}

function waitingFor(summary: MarginSummary, t: T): string | null {
  const reasons = blankReasons(summary);
  if (reasons.mixed) return t('Metrics mixed');
  const words: Record<KnownInput | 'other', string> = {
    available: t('Missing available'),
    usedMargin: t('Missing usedMargin'),
    maintenanceMargin: t('Missing maintenanceMargin'),
    initialMargin: t('Missing initialMargin'),
    collateral: t('Missing collateral'),
    unrealizedPnl: t('Missing unrealizedPnl'),
    other: t('Missing other'),
  };
  const notes = reasons.equityNotPositive ? [t('Metrics equity not positive')] : [];
  if (reasons.inputs.length) notes.push(t('Metrics waiting', { fields: reasons.inputs.map((k) => words[k]).join('; ') }));
  return notes.length ? notes.join(' ') : null;
}

export function AccountMetrics({ asset }: { asset: string }) {
  const { t } = metricsCopy.useCopy();
  const summary = useMarginSummary(asset);
  return (
    <section aria-label={t('Metrics heading')} className="lt-panel">
      <h2 className="lt-panel-title">{t('Metrics heading')}</h2>
      <LoadGate load={summary} thing={t('Metrics thing')}>
        {(s) => {
          const money = (v: string | null) =>
            v === null || s.asset === null ? fmtAmount(null) : `${fmtAmount(v, { places: 18 })} ${s.asset}`;
          const flat = s.positions === 0;
          const rows: [string, string, string, string][] = [
            ['equity', t('Metrics equity'), t('Metrics equity hint'), money(s.equity)],
            ['available', t('Metrics available'), t('Metrics available hint'), money(s.available)],
            ['used', t('Metrics used'), t('Metrics used hint'), money(s.usedMargin)],
            ['maintenance', t('Metrics maintenance'), t('Metrics maintenance hint'), money(s.totalMaintenanceMargin)],
            ['ratio', t('Metrics ratio'), t('Metrics ratio hint'), fmtPct(s.marginRatio, { places: 16, signed: false })],
          ];
          const waiting = waitingFor(s, t);
          return (
            <>
              <dl className="lt-stats">
                {rows.map(([id, label, hint, value]) => (
                  <div key={id}>
                    <dt title={hint}>{label}</dt>
                    <dd data-testid={`metric-${id}`} className="lt-num">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="lt-note">{flat ? t('Metrics no positions') : waiting === null ? t('Metrics exact') : null}</p>
              {waiting ? (
                <p role="status" className="lt-note lt-note-warn">
                  {waiting}
                </p>
              ) : null}
            </>
          );
        }}
      </LoadGate>
    </section>
  );
}
