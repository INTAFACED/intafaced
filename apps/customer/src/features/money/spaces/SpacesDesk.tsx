import type { ReactNode } from 'react';
import { Pane, Stats, Workspace, useAppProduct } from '@intafaced/ui/app';
import { NO_FIGURE } from '../../../shared/money';
import type { Space } from '../client';
import type { VerifyRefusal } from '../../../shared/verify-first';
import { VerifyFirstPane } from '../../../shared/verify-first-pane';
import { spacesDeskCopy } from './spaces-desk-copy';
import '@intafaced/ui/app/rooms/money.css';

export const useDesk = () => useAppProduct() === 'desktop';

function SpaceFacts({ spaces }: { spaces: readonly Space[] | null | undefined }) {
  const { t } = spacesDeskCopy.useCopy();
  const count = (n: number) => (spaces ? String(n) : spaces === null ? NO_FIGURE : t('reading'));
  const list = spaces ?? [];
  const assets = [...new Set(list.map((space) => space.assetId))];
  return (
    <Stats
      label={t('facts')}
      items={[
        { key: 'spaces', label: t('spaces'), value: count(list.length) },
        { key: 'named', label: t('named'), value: count(list.filter((space) => space.kind === 'named').length) },
        { key: 'targets', label: t('targets'), value: count(list.filter((space) => space.goalTarget !== null).length) },
        { key: 'locked', label: t('locked'), value: count(list.filter((space) => space.lockedUntil !== null).length) },
        {
          key: 'assets',
          label: t('assets'),
          value: spaces ? (assets.length ? assets.join(', ') : t('none')) : spaces === null ? NO_FIGURE : t('reading'),
        },
      ]}
    />
  );
}

export function SpacesDesk({
  title,
  description,
  overview,
  nav,
  spaces,
  verifyFirst,
  selected,
  listTitle,
  listTools,
  createWhy,
  list,
  plan,
  pots,
  unnamedTitle,
  unnamedLede,
  unnamed,
  sorter,
  savings,
}: {
  title: string;
  description: string;
  overview: ReactNode;
  nav: ReactNode;
  spaces: readonly Space[] | null | undefined;
  verifyFirst: VerifyRefusal | null;
  selected: ReactNode;
  listTitle: ReactNode;
  listTools: ReactNode;
  createWhy: ReactNode;
  list: ReactNode;
  plan: ReactNode;
  pots: ReactNode;
  unnamedTitle: string;
  unnamedLede: string;
  unnamed: ReactNode;
  sorter: ReactNode;
  savings: ReactNode;
}) {
  return (
    <div className="money-bank">
      <Workspace
        label={title}
        sideLabel={unnamedTitle}
        side={
          verifyFirst ? undefined : (
            <>
              <Pane title={unnamedTitle}>
                <p className="money-bank__lede">{unnamedLede}</p>
                <div className="money-bank__rows">{unnamed}</div>
              </Pane>
              <div className="money-bank__part">{sorter}</div>
              <div className="money-bank__part">{savings}</div>
            </>
          )
        }
      >
        <Pane title={title} level={1} sub={description} tools={overview}>
          {nav ? <div className="money-bank__nav">{nav}</div> : null}
          {verifyFirst ? null : <SpaceFacts spaces={spaces} />}
        </Pane>
        <div className="money-bank__part">{selected}</div>
        {verifyFirst ? (
          <VerifyFirstPane failure={verifyFirst} />
        ) : (
          <Pane title={listTitle} tools={<div className="money-bank__tools">{listTools}</div>} flush>
            {createWhy}
            <div className="money-bank__table">{list}</div>
          </Pane>
        )}
        {plan}
        <div className="money-bank__part">{pots}</div>
      </Workspace>
    </div>
  );
}
