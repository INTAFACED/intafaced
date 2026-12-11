// app-room: /money/activity/:id (the APP design system, packages/ui/src/app)
import { useRef, useState } from 'react';
import { useWhenSet } from '../../../shared/outside';
import type { ReactNode } from 'react';
import { Door, Icon, Key, PFig, PLine, PageHead, Skel, Tag } from '@intafaced/ui/app';
import { AmountText, AppFrame, StateNote } from './activity-app';
import { coinHref, fmtAmount, navigate, refusalCopy, useActivity, type ActivityItem } from './deps';
import { moneyCopy } from './copy';
import { ActivityNote } from './ActivityNote';
import { stamp } from '../../../shared/time';
import { titleOf } from './activity-view';
import { DETAIL_MAX_PAGES, findGroup, idFromPath, sharedOrder } from './activity-detail';
import { usePreferences } from '../../../shared/preferences';
import { useSession } from '../../session';
import { readSent, requestPath } from '../../pay';
import { withDeviceHandle } from '../../../data';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

type Fact = { label: string; value: ReactNode; ltr?: boolean };

function CopyButton({ value, copy }: { value: string; copy: Copy }) {
  const [done, setDone] = useState(false);
  return (
    <Key
      variant="line"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(
          () => {
            setDone(true);
            window.setTimeout(() => setDone(false), 2000);
          },
          () => undefined,
        );
      }}
    >
      {done ? <Icon name="check" small /> : null}
      {done ? copy.t('Copied') : copy.t('Copy reference')}
    </Key>
  );
}

function RefundPointer({ item, copy }: { item: ActivityItem; copy: Copy }) {
  if (item.kind !== 'transfer_in' && item.kind !== 'transfer_out') return null;
  const handle = item.counterparty?.handle ?? null;
  if (!handle)
    return (
      <p className="app-pline" data-testid="money-refund">
        {copy.t('Refund unnamed note')}
      </p>
    );
  const sent = item.kind === 'transfer_out';
  const href = sent ? '/pay/request' : requestPath({ to: handle, amount: item.amount, asset: item.asset });
  return (
    <p className="app-pline" data-testid="money-refund">
      {copy.t(sent ? 'Refund sent note' : 'Refund received note', { handle })}{' '}
      <a className="app-door" href={href} data-testid="money-refund-link">
        {sent ? copy.t('Refund sent link') : copy.t('Refund received link', { handle })}
      </a>
    </p>
  );
}

const titleFor = (item: ActivityItem, copy: Copy) => titleOf(item, copy.t, (key, handle) => copy.t(key, { handle }));

export default function ActivityDetail({ rawId }: { rawId: string }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances, layoutMode, timeZone } = usePreferences();
  const { userId } = useSession();
  const id = idFromPath(rawId);
  const activity = useActivity({ pageSize: 100 });
  const pages = useRef(0);
  const feed = activity.status === 'ready' ? activity.data : null;
  const group = feed ? findGroup(feed.items, id) : null;

  useWhenSet(feed, (feed) => {
    if (group || !feed.hasMore || feed.loadingMore || feed.moreFailed || pages.current >= DETAIL_MAX_PAGES) return;
    pages.current += 1;
    feed.loadMore();
  });

  const back = (
    <a
      className="app-door"
      href="/money/activity"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back();
        else navigate('/money/activity');
      }}
    >
      <Icon name="back" small />
      {t('Back to activity')}
    </a>
  );

  let pageTitle = t('Activity');
  let body: ReactNode;
  if (activity.status === 'loading') {
    body = (
      <section className="app-c8 app-panel" aria-busy="true" role="status" aria-label={t('Looking for this transaction')}>
        <Skel rows={3} label={t('Looking for this transaction')} />
      </section>
    );
  } else if (activity.status === 'error') {
    body = (
      <section className="app-c8 app-panel">
        <StateNote kind="error" title={t('Couldn’t load this transaction')} onRetry={activity.retry} retryLabel={t('Try again')} />
      </section>
    );
  } else if (activity.status === 'refused') {
    const words = refusalCopy(activity.code);
    body = (
      <section className="app-c8 app-panel">
        <StateNote kind="refused" title={words.title} body={words.body} code={words.reference} action={words.action} />
      </section>
    );
  } else if (activity.status === 'empty' || (feed && !group && !feed.hasMore) || (feed && !group && pages.current >= DETAIL_MAX_PAGES)) {
    body = (
      <section className="app-c8 app-panel">
        <StateNote
          kind="empty"
          title={t('Transaction not found')}
          body={t('Transaction not found body')}
          action={{ label: t('Back to activity'), href: '/money/activity' }}
        />
      </section>
    );
  } else if (!group && feed?.moreFailed) {
    body = (
      <section className="app-c8 app-panel">
        <StateNote kind="error" title={t('Couldn’t load this transaction')} onRetry={feed.loadMore} retryLabel={t('Try again')} />
      </section>
    );
  } else if (!group) {
    body = (
      <section className="app-c8 app-panel" aria-busy="true" role="status" aria-label={t('Looking for this transaction')}>
        <Skel rows={3} label={t('Looking for this transaction')} />
        <PLine>{t('Looking for this transaction')}</PLine>
      </section>
    );
  } else {
    const item = withDeviceHandle(group.main, userId ? readSent(userId) : []);
    const up = item.direction === 'in';
    const cancelled = group.kind === 'cancelled';
    const holding = group.kind === 'open' || item.kind === 'order_hold';
    const title = cancelled ? t('Order cancelled · nothing spent') : titleFor(item, copy);
    pageTitle = title;
    const amount = fmtAmount(item.amount);
    const bought = group.lines.find((line) => line.purchase === true)?.asset ?? null;
    const sharedOrderId = group.lines.length > 1 ? sharedOrder(group.lines) : null;
    const facts: Fact[] = [
      { label: t('Type'), value: title },
      { label: t('Direction'), value: up ? t('Money in direction') : t('Money out direction') },
      { label: t('Asset'), value: item.asset },
      ...(item.counterparty ? [{ label: t('Counterparty'), value: `@${item.counterparty.handle}` }] : []),
      ...(item.paymentNote ? [{ label: t('Payment note'), value: item.paymentNote }] : []),
      ...(item.spaceName ? [{ label: t('Account'), value: item.spaceName }] : []),
      { label: t('When'), value: <time dateTime={item.postedAt}>{stamp(item.postedAt, timeZone)}</time> },
      { label: t('Reference'), value: <code className="app-actmono">{item.txId}</code>, ltr: true },
      { label: t('Record number'), value: <code className="app-actmono">{item.id}</code>, ltr: true },
    ];
    body = (
      <>
        <div className="app-c8 app-stack app-stack--col">
          <section data-testid="money-card" className="app-panel" aria-label={t('Details')}>
            <div className="app-panel__head">
              <h2 className="app-head">{t('Details')}</h2>
              <Tag>{holding ? t('Set aside') : t('Completed')}</Tag>
            </div>
            <PFig>
              <span className="app-title">
                <AmountText
                  value={cancelled ? `${amount} ${item.asset}` : `${up ? '+' : '−'}${amount} ${item.asset}`}
                  hidden={hideBalances}
                  gain={!holding && !cancelled && up}
                />
              </span>
              <span className="app-label app-t2">
                {holding ? (
                  <span data-testid="money-act__hold">{t('Set aside')}</span>
                ) : (
                  <span data-testid="money-act__done">{t('Completed')}</span>
                )}
                <span aria-hidden="true"> · </span>
                <time dateTime={item.postedAt}>{stamp(item.postedAt, timeZone)}</time>
              </span>
              {holding && <span className="app-label app-t2">{t('Set aside note')}</span>}
            </PFig>
            <dl className="app-lines" aria-label={t('Details')}>
              {facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd dir={fact.ltr ? 'ltr' : undefined}>{fact.value}</dd>
                </div>
              ))}
            </dl>
            <PLine top ruled>
              {t('Reference note')}
            </PLine>
            <div className="app-panelkeys app-actkeys">
              <CopyButton value={item.txId} copy={copy} />
              <Key variant="line" href="/support">
                {t('Report a problem')}
              </Key>
            </div>
            <PLine top>{t('Report a problem note')}</PLine>
            <RefundPointer item={item} copy={copy} />
            {bought || item.orderId ? (
              <div className="app-panelkeys app-actkeys">
                {bought && <Door href={coinHref(bought, 'simple')}>{t('See {asset} history', { asset: bought })}</Door>}
                {item.orderId && <Door href="/money/activity?tab=orders">{t('See the order')}</Door>}
              </div>
            ) : null}
            <ActivityNote key={item.id} item={item} />
          </section>
        </div>
        <div className="app-c4 app-stack app-stack--col">
          {group.lines.length > 1 && (
            <section data-testid="money-card" className="app-panel" aria-label={t('Parts of this transaction')}>
              <div className="app-panel__head">
                <h2 className="app-head">{t('Parts of this transaction')}</h2>
              </div>
              {sharedOrderId && (
                <p className="app-pline" data-label="shared-reference">
                  {t('Parts share order')} <code className="app-actmono">{sharedOrderId}</code>
                </p>
              )}
              <table data-testid="money-table" className="app-table app-actparts-table">
                <thead>
                  <tr>
                    <th scope="col" className="app-table__l">
                      {t('Part')}
                    </th>
                    <th scope="col" className="app-table__l">
                      {t('Date')}
                    </th>
                    <th scope="col">{t('Amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {group.lines.map((line) => (
                    <tr key={line.id}>
                      <td data-label={t('Part')} className="app-table__l">
                        {titleFor(line, copy)}
                      </td>
                      <td data-testid="money-act__time" data-label={t('Date')} className="app-table__l app-t2">
                        <time dateTime={line.postedAt}>{stamp(line.postedAt, timeZone)}</time>
                      </td>
                      <td data-label={t('Amount')}>
                        <AmountText
                          value={`${line.direction === 'in' ? '+' : '−'}${fmtAmount(line.amount)} ${line.asset}`}
                          hidden={hideBalances}
                          gain={line.direction === 'in'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </>
    );
  }
  return (
    <AppFrame>
      <div data-testid="if-money" data-density={layoutMode === 'pro' ? 'pro' : undefined}>
        <div className="app-grid">
          <PageHead title={pageTitle} aside={back} lede={back} />
          {body}
        </div>
      </div>
    </AppFrame>
  );
}
