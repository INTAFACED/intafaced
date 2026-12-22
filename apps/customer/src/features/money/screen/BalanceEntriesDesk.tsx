import type { ReactNode } from 'react';
import { HIDDEN_MASK, Icon, Key, Pane, PaneTabs, Skel, Stats, Workspace, type PaneTab, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/money.css';
import { stamp } from '../../../shared/time';
import { usePreferences } from '../../../shared/preferences';
import { fmtAmount, navigate } from './deps';
import { moneyCopy } from './copy';
import { balanceEntriesHref, feeIsZero, signedOf } from './balance-entries-model';
import type { BalanceEntriesState } from './balance-entries-source';
import { entryFigures } from './balance-entries-figures';
import { setAsideLabel, setAsideLines, setAsideRef, setAsideSum } from './set-aside';
import { useLockSplits } from './portfolio-source';

const EVERY = 'all';

type Ready = Extract<BalanceEntriesState, { status: 'ready' }>;

export function BalanceEntriesDesk({
  asset,
  accountId,
  spaces,
  ready,
  instead,
  accountLabel,
}: {
  asset: string;
  accountId: string | null;
  spaces: readonly { id: string; name: string }[];
  ready: Ready | null;
  instead: ReactNode;
  accountLabel: (accountId: string) => string;
}) {
  const { t } = moneyCopy.useCopy();
  const title = t('Balance entries title', { asset });
  const tabs: PaneTab<string>[] = [
    { id: EVERY, label: t('Entries all accounts'), href: balanceEntriesHref(asset) },
    { id: 'main', label: t('Entries main account'), href: balanceEntriesHref(asset, 'main') },
    ...spaces.map((space) => ({ id: space.id, label: space.name, href: balanceEntriesHref(asset, space.id) })),
  ];
  return (
    <div data-testid="if-money" className="money-entries">
      <Workspace label={title} sideLabel={t('Set aside title')} side={asset === '' ? undefined : <SetAsideRail asset={asset} />}>
        <Pane
          title={title}
          level={1}
          sub={t('Balance entries lead', { asset })}
          tools={
            <a
              className="app-link"
              href="/money"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                navigate('/money');
              }}
            >
              {t('Back to your money')}
            </a>
          }
        />
        <PaneTabs label={t('Entries account scope')} value={accountId ?? EVERY} tabs={tabs} />
        {ready === null ? (
          <Pane fill>{instead}</Pane>
        ) : (
          <EntryLedger read={ready} asset={asset} title={title} accountLabel={accountLabel} />
        )}
      </Workspace>
    </div>
  );
}

function EntryLedger({
  read,
  asset,
  title,
  accountLabel,
}: {
  read: Ready;
  asset: string;
  title: string;
  accountLabel: (accountId: string) => string;
}) {
  const { t } = moneyCopy.useCopy();
  const { hideBalances: hidden, timeZone } = usePreferences();
  const figures = entryFigures(read.rows, read.check);
  const balance = fmtAmount(read.check.balance, { round: 'down' });
  const show = (value: string) => (hidden ? HIDDEN_MASK : value);
  const newest = read.rows[0];
  const oldest = read.rows.at(-1);
  const stats: Stat[] = [
    { key: 'balance', label: t('Entries figure balance', { asset }), value: show(balance) },
    ...(figures
      ? [
          { key: 'in', label: t('Money in direction'), value: show(`+${fmtAmount(figures.moneyIn)}`), trend: 'gain' as const },
          { key: 'out', label: t('Money out direction'), value: show(`−${fmtAmount(figures.moneyOut)}`), trend: 'loss' as const },
        ]
      : []),
    {
      key: 'entries',
      label: t('Entries figure count'),
      value: read.hasMore
        ? t('Entries figure read', { read: String(read.rows.length), total: String(read.check.entryCount) })
        : String(read.check.entryCount),
    },
    ...(newest ? [{ key: 'newest', label: t('Entries figure newest'), value: stamp(newest.postedAt, timeZone) }] : []),
    ...(oldest && !read.hasMore ? [{ key: 'first', label: t('Entries figure first'), value: stamp(oldest.postedAt, timeZone) }] : []),
  ];
  return (
    <>
      <Pane>
        <Stats items={stats} label={title} />
        <p className="money-entries__check" role="status">
          <Icon name="check" small />
          <b>{t('Entries check label')}</b>
          <span>{t('Entries add up', { count: String(read.check.entryCount), balance: hidden ? HIDDEN_MASK : balance, asset })}</span>
        </p>
      </Pane>
      <section className="money-desk__scroll" aria-label={title} tabIndex={0}>
        <table className="money-desk__table money-entries__table" data-testid="money-table">
          <thead>
            <tr>
              <th scope="col">{t('Entries column when')}</th>
              <th scope="col" data-word="">
                {t('Entries column what')}
              </th>
              <th scope="col" data-word="">
                {t('Entries column account')}
              </th>
              <th scope="col">{t('Entries column amount')}</th>
              {figures ? <th scope="col">{t('Entries column after')}</th> : null}
              <th scope="col">{t('Entries column fee')}</th>
              <th scope="col" data-word="">
                {t('Entries column state')}
              </th>
              <th scope="col" data-word="">
                {t('Entries column reference')}
              </th>
            </tr>
          </thead>
          <tbody>
            {read.rows.map((row, index) => {
              const up = row.direction === 'debit';
              return (
                <tr key={`${row.accountId}:${row.txId}:${row.entryId ?? row.direction + row.amount}`}>
                  <td>
                    <time dateTime={row.postedAt}>{stamp(row.postedAt, timeZone)}</time>
                  </td>
                  <td data-word="">{up ? t('Money in direction') : t('Money out direction')}</td>
                  <td data-word="">{accountLabel(row.accountId)}</td>
                  <td data-trend={hidden ? undefined : up ? 'gain' : 'loss'}>
                    {signedOf(row) === null ? '—' : show(`${up ? '+' : '−'}${fmtAmount(row.amount)}`)}
                  </td>
                  {figures ? <td>{show(fmtAmount(figures.after[index] ?? null))}</td> : null}
                  <td data-testid="entry-fee" data-empty={row.fee == null || feeIsZero(row.fee) || undefined}>
                    {row.fee == null ? t('Entries fee unknown') : feeIsZero(row.fee) ? t('No fee') : show(`${fmtAmount(row.fee)} ${asset}`)}
                  </td>
                  <td data-word="" data-testid="entry-state">
                    {row.state === 'completed' ? t('Completed') : '—'}
                  </td>
                  <td data-word="">
                    <code>{row.txId}</code>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {read.hasMore || read.moreFailed ? (
        <Pane>
          <div className="money-entries__more">
            {read.moreFailed ? <span role="alert">{t('Couldn’t load more')}</span> : null}
            {read.hasMore ? (
              <Key variant="grey" onPress={read.loadMore} disabled={read.loadingMore}>
                {t('Load more')}
              </Key>
            ) : null}
          </div>
        </Pane>
      ) : null}
    </>
  );
}

function SetAsideRail({ asset }: { asset: string }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances: hidden } = usePreferences();
  const splits = useLockSplits(true);
  const split = splits.status === 'ready' ? splits.data[asset] : undefined;
  const lines = setAsideLines(split);
  const sum = split?.total === undefined ? null : setAsideSum(split, split.total);
  const figure = (value: string) => (hidden ? HIDDEN_MASK : fmtAmount(value));
  const body = () => {
    if (splits.status === 'loading') return <Skel rows={2} label={t('Set aside title')} />;
    if (splits.status !== 'ready' && splits.status !== 'empty') return <p className="money-desk__note">{t('Set aside unavailable')}</p>;
    if (lines.length === 0) return <p className="money-desk__note">{t('Set aside none', { asset })}</p>;
    return (
      <>
        <table className="money-desk__table" data-inset="" data-testid="set-aside">
          <thead>
            <tr>
              <th scope="col">{t('Set aside column what')}</th>
              <th scope="col">{t('Set aside column amount')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td title={setAsideRef(line.what)}>{setAsideLabel(line.what, copy)}</td>
                <td>{hidden ? HIDDEN_MASK : `${fmtAmount(line.amount)} ${asset}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {sum && split?.total !== undefined ? (
          <p className="money-desk__note" data-testid="set-aside-sum">
            {t(sum.adds ? 'Set aside adds up' : 'Set aside does not add up', {
              available: figure(split.available),
              setAside: figure(sum.setAside),
              total: figure(split.total),
              asset,
            })}
          </p>
        ) : null}
      </>
    );
  };
  return (
    <Pane title={t('Set aside title')} level={2}>
      <p className="money-desk__note">{t('Set aside intro')}</p>
      {body()}
    </Pane>
  );
}
