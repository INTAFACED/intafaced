import { Suspense, type ReactNode } from 'react';
import { Mono, Pairs, Pane, PaneRow, PaneStack, Workspace, type Pair } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/wayin.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { MarketStates, MarketsTable, MarketsTape, useLiveMarkets } from './LiveMarkets';
import { wayInDeskCopy } from './way-in-desk-copy';

const WayInDay = lazyPart(() => import('./WayInDay'), STAY_ON_PAGE);

/** External: The desktop way in: the task and its facts in the rail, where every desktop room keeps its action, beside the live markets. */
export function WayInDesk({
  task,
  label,
  room,
  facts,
  rail = false,
}: {
  task: ReactNode;
  label: string;
  room?: string;
  facts?: ReactNode;
  rail?: boolean;
}) {
  const live = useLiveMarkets();
  const lead = live.lines.find((line) => line.mode === 'OPEN' && line.ticker) ?? null;
  const day = lead ? (
    <Suspense fallback={<span />}>
      <WayInDay symbol={lead.market.symbol} quote={lead.market.quoteAsset} tickSize={lead.market.tickSize} fill={!rail} />
    </Suspense>
  ) : null;
  if (rail)
    return (
      <Workspace
        side={
          <>
            <div className="wy-task" data-system="app" data-room={room}>
              {task}
            </div>
            {facts}
            {day}
            <MarketStates live={live} />
            <BeforeYouSignIn />
          </>
        }
        sideLabel={label}
      >
        <MarketsTape live={live} />
        <MarketsTable live={live} />
      </Workspace>
    );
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
      <MarketsTable live={live} fill={false} />
      <PaneRow cols="minmax(0, 1.5fr) minmax(0, 1fr)" fill>
        {day ?? <span />}
        <PaneStack>
          <MarketStates live={live} />
          <BeforeYouSignIn />
        </PaneStack>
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
