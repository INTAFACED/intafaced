import type { ReactNode } from 'react';

const KPI_MAX = 8;

export type KpiTileProps = {
  label: string;
  period: string;
  href: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: 'attention';
  size?: 'text';
};

function KpiTile({ label, period, href, value, note, tone, size }: KpiTileProps) {
  return (
    <a className={`pp-kpi pp-kpi--link${tone ? ` pp-kpi--${tone}` : ''}`} href={href}>
      <span className="pp-kpi-label">
        {label}
        <em>{period}</em>
      </span>
      <strong className={`pp-kpi-value numeric${size === 'text' ? ' pp-kpi-value--text' : ''}`}>{value}</strong>
      {note && <small className="pp-kpi-note">{note}</small>}
    </a>
  );
}

export function KpiStrip({ label, tiles }: { label: string; tiles: readonly KpiTileProps[] }) {
  return (
    <div className="pp-kpis" role="group" aria-label={label}>
      {tiles.slice(0, KPI_MAX).map((tile) => (
        <KpiTile key={`${tile.label}:${tile.period}`} {...tile} />
      ))}
    </div>
  );
}
