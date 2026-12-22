import type { ReactNode } from 'react';
import { Pane, PaneEmpty, PaneRow, Stats } from '@intafaced/ui/app';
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

/** External: One of a records room's lower panes before a wallet is connected: its title and its table's columns. */
export type UnownedPane = { title: string; columns: readonly string[] };

function BlankTable({ label, columns, said }: { label: string; columns: readonly string[]; said: ReactNode }) {
  return (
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
  );
}

/** External: A records room's lower panes before a wallet is connected, each a blank table that says no wallet is connected, with what stands beside them. */
export function UnownedPanes({ panes, beside }: { panes: readonly UnownedPane[]; beside?: ReactNode }) {
  const { t } = recordsCopy.useCopy();
  const cols = [...panes.map(() => 'minmax(0, 1fr)'), ...(beside ? ['minmax(0, 1fr)'] : [])];
  return (
    <PaneRow cols={cols.join(' ')}>
      {panes.map((pane) => (
        <Pane key={pane.title} title={pane.title} level={2} flush>
          <BlankTable label={pane.title} columns={pane.columns} said={<span className="rec-unknown">{t('noWallet')}</span>} />
        </Pane>
      ))}
      {beside}
    </PaneRow>
  );
}

/** External: A records room before a wallet is connected: its own figures, table columns and lower panes, with the blocker named where the rows would be. */
export function RecordsUnowned({
  label,
  stats,
  columns,
  lead,
  what,
  panes,
  beside,
  children,
}: {
  label: string;
  stats: readonly string[];
  columns?: readonly string[];
  lead: string;
  what?: string;
  panes?: readonly UnownedPane[];
  beside?: ReactNode;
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
        {columns ? <BlankTable label={label} columns={columns} said={said} /> : <div className="rec-state">{said}</div>}
      </div>
      {(panes ?? []).length > 0 || beside ? <UnownedPanes panes={panes ?? []} beside={beside} /> : null}
    </>
  );
}
