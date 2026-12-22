import type { ReactNode } from 'react';
import { Mono, Pairs, Pane, PaneRow, Workspace, type Pair } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/wayin.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { MarketStates, MarketsTable, MarketsTape, useLiveMarkets } from './LiveMarkets';
import { wayInDeskCopy } from './way-in-desk-copy';

/** External: The desktop way in: the task and its facts in the rail, where every desktop room keeps its action, beside the live markets. */
export function WayInDesk({ task, label, room, facts }: { task: ReactNode; label: string; room?: string; facts?: ReactNode }) {
  const live = useLiveMarkets();
  return (
    <Workspace
      side={
        <>
          <div className="wy-task" data-system="app" data-room={room}>
            {task}
          </div>
          {facts}
        </>
      }
      sideLabel={label}
    >
      <MarketsTape live={live} />
      <MarketsTable live={live} />
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
        <MarketStates live={live} />
        <BeforeYouSignIn />
      </PaneRow>
    </Workspace>
  );
}

function BeforeYouSignIn() {
  const { t } = wayInDeskCopy.useCopy();
  const links: Pair[] = [
    { key: 'address', label: t('thisAddress'), value: typeof location === 'undefined' ? t('noneKnown') : <Mono>{location.host}</Mono> },
    ...[
      { key: 'official', label: t('officialChannels'), href: '/help/official-channels', open: t('officialOpen') },
      { key: 'status', label: t('platformStatus'), href: '/status', open: t('statusOpen') },
      { key: 'help', label: t('help'), href: '/help', open: t('helpOpen') },
    ]
      .filter((row) => !isHiddenPath(row.href))
      .map((row) => ({ key: row.key, label: row.label, value: <a href={row.href}>{row.open}</a> })),
  ];
  return (
    <Pane title={t('checkTitle')} sub={t('checkSub')}>
      <Pairs items={links} />
    </Pane>
  );
}
