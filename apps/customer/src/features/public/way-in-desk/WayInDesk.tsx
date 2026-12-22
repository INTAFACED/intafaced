import type { ReactNode } from 'react';
import { Mono, Pairs, Pane, PaneRow, Workspace, type Pair } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/wayin.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { MarketStates, MarketsTable, MarketsTape, useLiveMarkets } from './LiveMarkets';
import { wayInDeskCopy } from './way-in-desk-copy';

/** External: The desktop way in: the task in the rail, where every desktop room keeps its action, beside the live markets. */
export function WayInDesk({
  task,
  label,
  room,
  facts,
  checks = true,
}: {
  task: ReactNode;
  label: string;
  room?: string;
  facts?: ReactNode;
  checks?: boolean;
}) {
  const live = useLiveMarkets();
  return (
    <Workspace
      side={
        <div className="wy-task" data-room={room}>
          {task}
        </div>
      }
      sideLabel={label}
    >
      {facts}
      <MarketsTape live={live} />
      <MarketsTable live={live} />
      {checks && (
        <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
          <MarketStates live={live} />
          <BeforeYouSignIn />
        </PaneRow>
      )}
    </Workspace>
  );
}

export function BeforeYouSignIn({ bare = false }: { bare?: boolean }) {
  const { t } = wayInDeskCopy.useCopy();
  const links: Pair[] = [
    { key: 'address', label: t('thisAddress'), value: <Mono>{location.host}</Mono> },
    ...[
      { key: 'official', label: t('officialChannels'), href: '/help/official-channels', open: t('officialOpen') },
      { key: 'status', label: t('platformStatus'), href: '/status', open: t('statusOpen') },
      { key: 'help', label: t('help'), href: '/help', open: t('helpOpen') },
    ]
      .filter((row) => !isHiddenPath(row.href))
      .map((row) => ({ key: row.key, label: row.label, value: <a href={row.href}>{row.open}</a> })),
  ];
  if (bare) return <Pairs items={links} />;
  return (
    <Pane title={t('checkTitle')} sub={t('checkSub')}>
      <Pairs items={links} />
    </Pane>
  );
}
