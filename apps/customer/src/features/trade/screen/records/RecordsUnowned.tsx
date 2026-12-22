import type { ReactNode } from 'react';
import { PaneEmpty, Stats } from '@intafaced/ui/app';
import { recordsCopy } from './records-copy';

/** External: A records room's figures before a wallet is connected: each one says no wallet is connected, so the room keeps its full layout. */
export function UnownedStrip({ label, stats }: { label: string; stats: readonly string[] }) {
  const { t } = recordsCopy.useCopy();
  return (
    <section className="rec-strip rec-unowned" aria-label={label}>
      <Stats label={label} items={stats.map((s) => ({ key: s, label: s, value: <span className="rec-unknown">{t('noWallet')}</span> }))} />
    </section>
  );
}

/** External: A records room before a wallet is connected: its own figures and table columns, with the blocker named where the rows would be. */
export function RecordsUnowned({
  label,
  stats,
  columns,
  lead,
  what,
  children,
}: {
  label: string;
  stats: readonly string[];
  columns?: readonly string[];
  lead: string;
  what?: string;
  children?: ReactNode;
}) {
  const said = (
    <>
      <PaneEmpty>{lead}</PaneEmpty>
      {what ? <p className="rec-lead">{what}</p> : null}
      {children}
    </>
  );
  return (
    <>
      <UnownedStrip label={label} stats={stats} />
      <div className="rec-fill">
        {columns ? (
          <table className="rec-table rec-blank" aria-label={label}>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={columns.length}>{said}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <div className="rec-state">{said}</div>
        )}
      </div>
    </>
  );
}
