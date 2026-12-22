import { ButtonLink, Tag } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { execCopy } from './copy';

interface Capability {
  id: 'routing' | 'arbitrage' | 'making';
  blocker: string;
}

export function RoutingTab() {
  const { t } = execCopy.useCopy();
  const reason = t('Routing static blocker');
  const rows: Capability[] = [
    { id: 'routing', blocker: reason },
    { id: 'arbitrage', blocker: `${reason} ${t('Arbitrage extra')}` },
    { id: 'making', blocker: `${reason} ${t('Making extra')}` },
  ];
  const capColumns: Column<Capability>[] = [
    { key: 'name', label: t('Capability'), cell: (c) => t(`Capability ${c.id}`) },
    { key: 'state', label: t('Status'), cell: () => <Tag tone="warn">{t('Blocked')}</Tag> },
    { key: 'why', label: t('Why'), cell: (c) => <span className="whitespace-normal">{c.blocker}</span> },
  ];

  return (
    <div className="lt-stack">
      <div className="lt-toolbar">
        <ButtonLink size="sm" href="/quant/studio">
          {t('Open Quant Studio')}
        </ButtonLink>
      </div>
      <Table caption={t('Capabilities')} dense scroll columns={capColumns} rows={rows} rowKey={(c) => c.id} />
    </div>
  );
}
