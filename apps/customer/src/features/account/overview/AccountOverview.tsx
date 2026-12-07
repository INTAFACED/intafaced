import type { CSSProperties, ReactNode } from 'react';
import { StateBlock, Text } from '@intafaced/ui/lit';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { IDENTITY_PROFILE_GET } from '@intafaced/contracts/identity-profile-procedures';
import type { VenueAccountSummary } from '@intafaced/contracts/trade-venue-door';
import { handleNamed } from '../../../data/identity';
import { isHiddenPath } from '../../../app/feature-registry';
import { useResource } from '../../../shared/resource';
import { displayAmount } from '../../../shared/money';
import { useSession } from '../../session';
import { usePolled } from '../../protocol';
import { TestMark, useAsOfText, useTradingAddress, useVenueApi, useVenueMode, type VenueBalance, type VenueUp } from '../../trade';
import { accountOverviewCopy } from './overview-copy';
import { ringDegrees, shareOf } from './overview-math';
import './overview.css';

type T = ReturnType<typeof accountOverviewCopy.useCopy>['t'];

/** How often the venue account is read again while the page is open. */
const READ_EVERY_MS = 5_000;

/** The account's own links, each to a room we have; one the build hides draws nothing. */
const LINKS = [
  { href: '/account/investing', key: 'navOverview' },
  { href: '/money', key: 'navMoney' },
  { href: '/bank/transfers', key: 'navTransfers' },
  { href: '/bank/statements', key: 'navStatements' },
  { href: '/trade/orders', key: 'navOrders' },
  { href: '/support', key: 'navSupport' },
  { href: '/uc/account', key: 'navSettings' },
] as const;

/**
 * The account overview (intafaced issue 14390, the redesign's S23 account page): the person's name, the account's own
 * links, then the value of their own wallet's venue account as the venue reports it (free and used as margin, each as a
 * share of the value, with a ring), what may be withdrawn, what it holds, and one status block per trading programme we
 * run (margin mode, margin health, perpetual futures), each with its one way onward. It reads only: nothing on it writes
 * and no money moves. Every figure is the venue's own with its time; a figure the venue does not report says so.
 */
export function AccountOverview() {
  const { t } = accountOverviewCopy.useCopy();
  return (
    <div className="acov" data-testid="account-overview">
      <header className="acov-head">
        <Heading />
        <nav aria-label={t('sections')} className="acov-nav" data-testid="account-overview-nav">
          <ul>
            {LINKS.filter((link) => !isHiddenPath(link.href)).map((link) => (
              <li key={link.href}>
                <a href={link.href} aria-current={link.href === '/account/investing' ? 'page' : undefined}>
                  {t(link.key)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <Body />
    </div>
  );
}

/** The person's display name, else their @handle, else plain words; a read that fails leaves the plain words. */
function Heading() {
  const { api, userId } = useSession();
  const { t } = accountOverviewCopy.useCopy();
  const me = useResource((signal) => api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed }), `acov-me:${userId}`);
  const profile = useResource((signal) => api.call(IDENTITY_PROFILE_GET, undefined, { signal }), `acov-profile:${userId}`);
  const name = profile.resource.status === 'ready' ? profile.resource.data.displayName : null;
  const handle = me.resource.status === 'ready' ? me.resource.data.handle : null;
  const loading = me.resource.status === 'loading' || profile.resource.status === 'loading';
  return (
    <Text as="h1" variant="title" className="acov-title" aria-busy={loading} data-testid="account-overview-name">
      {loading ? <span className="acov-bone" aria-hidden="true" /> : (name ?? (handle ? `@${handle}` : t('yourAccount')))}
    </Text>
  );
}

function Body() {
  const { t } = accountOverviewCopy.useCopy();
  const mode = useVenueMode();
  const owner = useTradingAddress();
  if (mode.mode === 'checking') return <StateBlock kind="loading" rows={4} label={t('loadingAccount')} testId="account-overview-loading" />;
  if (mode.mode === 'off')
    return <StateBlock kind="refused" title={t('venueOffTitle')} body={t('venueOffBody')} testId="account-overview-off" />;
  if (!mode.status.available)
    return (
      <StateBlock
        kind="refused"
        title={t('venueDownTitle')}
        body={mode.status.refusal.detail}
        code={mode.status.refusal.code}
        testId="account-overview-down"
      />
    );
  if (!owner) return <StateBlock kind="empty" title={t('noWalletTitle')} body={t('noWalletBody')} testId="account-overview-no-wallet" />;
  return <VenueAccount key={owner} owner={owner} status={mode.status} />;
}

function VenueAccount({ owner, status }: { owner: string; status: VenueUp }) {
  const { t } = accountOverviewCopy.useCopy();
  const venue = useVenueApi();
  const id = status.venue.id;
  const summary = usePolled((signal) => venue.accountSummary(owner, signal, id), `acov:sum:${owner}:${id}`, READ_EVERY_MS);
  const balances = usePolled((signal) => venue.balances(owner, signal, undefined, id), `acov:bal:${owner}:${id}`, READ_EVERY_MS);
  const positions = usePolled((signal) => venue.positions(owner, signal, { venueId: id }), `acov:pos:${owner}:${id}`, READ_EVERY_MS);
  if (!summary.data && summary.failure)
    return (
      <StateBlock kind="error" title={t('readFailed')} retryLabel={t('retry')} onRetry={summary.reload} testId="account-overview-failed" />
    );
  if (!summary.data) return <StateBlock kind="loading" rows={4} label={t('loadingAccount')} testId="account-overview-loading" />;
  const s = summary.data.value;
  return (
    <div className="acov-body" data-testid="account-overview-body">
      <Value summary={s} asOf={summary.data.asOf} status={status} />
      <Withdrawable summary={s} />
      <Holdings rows={balances.data?.value ?? null} failed={!balances.data && Boolean(balances.failure)} onRetry={balances.reload} />
      <div className="acov-programmes">
        <MarginMode summary={s} />
        <MarginHealth summary={s} />
        <Perps count={positions.data ? positions.data.value.length : null} />
      </div>
    </div>
  );
}

/** The account's value, its free and used-as-margin parts with each one's share, and a ring of the free share. */
function Value({ summary, asOf, status }: { summary: VenueAccountSummary; asOf: string; status: VenueUp }) {
  const { t } = accountOverviewCopy.useCopy();
  const asOfText = useAsOfText();
  const value = t('valueOf', { amount: displayAmount(summary.equity), asset: summary.asset });
  const freeShare = shareOf(summary.free, summary.equity);
  const usedShare = shareOf(summary.usedMargin, summary.equity);
  const degrees = ringDegrees(freeShare);
  return (
    <section className="acov-value" aria-labelledby="acov-value-title" data-testid="account-overview-value">
      <div className="acov-value__figures">
        <Text as="h2" variant="body" id="acov-value-title">
          {t('valueTitle')}
        </Text>
        <Text variant="figure" data-testid="account-overview-equity" data-value={summary.equity}>
          {value}
        </Text>
        <Text variant="caption" className="acov-muted" data-testid="account-overview-source">
          {t('source', { venue: status.venue.displayName })} · {asOfText(asOf)} <TestMark test={status.test} />
        </Text>
        <dl className="acov-parts">
          <Part name="free" label={t('free')} share={freeShare} amount={summary.free} asset={summary.asset} t={t} />
          <Part name="used" label={t('usedMargin')} share={usedShare} amount={summary.usedMargin} asset={summary.asset} t={t} />
        </dl>
      </div>
      <figure
        className="acov-ring"
        data-testid="account-overview-ring"
        data-degrees={degrees ?? 'none'}
        style={{ '--acov-arc': `${degrees ?? 0}deg` } as CSSProperties}
        aria-label={freeShare === null ? t('chartNone') : t('chartLabel', { share: freeShare })}
        role="img"
      >
        <figcaption className="acov-ring__label">
          <Text variant="body" as="span">
            {t('valueTitle')}
          </Text>
          <Text variant="readout" as="span">
            {value}
          </Text>
        </figcaption>
      </figure>
    </section>
  );
}

function Part({
  name,
  label,
  share,
  amount,
  asset,
  t,
}: {
  name: string;
  label: string;
  share: string | null;
  amount: string;
  asset: string;
  t: T;
}) {
  return (
    <div className="acov-part" data-part={name} data-value={amount}>
      <dt>{label}</dt>
      <dd className="acov-part__share">{share === null ? t('shareNone') : `${share}%`}</dd>
      <dd className="acov-part__amount">{t('valueOf', { amount: displayAmount(amount), asset })}</dd>
    </div>
  );
}

/** What the venue says may be withdrawn now, beside what is free; a figure it does not report says so. */
function Withdrawable({ summary }: { summary: VenueAccountSummary }) {
  const { t } = accountOverviewCopy.useCopy();
  const now =
    summary.withdrawable === undefined ? null : t('valueOf', { amount: displayAmount(summary.withdrawable), asset: summary.asset });
  return (
    <section className="acov-block" aria-labelledby="acov-withdraw-title" data-testid="account-overview-withdrawable">
      <Text as="h2" variant="heading" id="acov-withdraw-title" className="acov-block__head">
        {t('withdrawableTitle')} <span className="acov-block__state">{now ?? t('withdrawableNotReported')}</span>
      </Text>
      <table className="acov-table">
        <tbody>
          <tr>
            <th scope="row">{t('withdrawableFree')}</th>
            <td>{t('valueOf', { amount: displayAmount(summary.free), asset: summary.asset })}</td>
          </tr>
          <tr>
            <th scope="row">{t('withdrawableNow')}</th>
            <td data-testid="account-overview-withdrawable-now">{now ?? t('withdrawableNotReported')}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** Each asset the venue account holds, free, locked and in total; empty, still reading, or not read with its retry. */
function Holdings({ rows, failed, onRetry }: { rows: readonly VenueBalance[] | null; failed: boolean; onRetry: () => void }) {
  const { t } = accountOverviewCopy.useCopy();
  let body: ReactNode;
  if (rows === null)
    body = failed ? (
      <StateBlock kind="error" title={t('readFailed')} retryLabel={t('retry')} onRetry={onRetry} />
    ) : (
      <StateBlock kind="loading" rows={2} label={t('loadingAccount')} />
    );
  else if (rows.length === 0)
    body = <StateBlock kind="empty" title={t('holdingsEmpty')} action={{ label: t('holdingsEmptyAction'), href: '/money' }} />;
  else
    body = (
      <table className="acov-table acov-table--holdings">
        <thead>
          <tr>
            <th scope="col">{t('hAsset')}</th>
            <th scope="col">{t('hFree')}</th>
            <th scope="col">{t('hLocked')}</th>
            <th scope="col">{t('hTotal')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.asset} data-asset={row.asset}>
              <th scope="row">{row.asset}</th>
              <td>{displayAmount(row.free)}</td>
              <td>{displayAmount(row.locked)}</td>
              <td>{displayAmount(row.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <section className="acov-block" aria-labelledby="acov-holdings-title" data-testid="account-overview-holdings">
      <Text as="h2" variant="heading" id="acov-holdings-title" className="acov-block__head">
        {t('holdingsTitle')}
      </Text>
      {body}
    </section>
  );
}

/** One programme: its name, its state, a line on what it is, and its one way onward. */
function Programme({
  name,
  title,
  state,
  body,
  action,
}: {
  name: string;
  title: string;
  state: string;
  body: string;
  action?: { label: string; href: string };
}) {
  const shown = action && !isHiddenPath(action.href) ? action : null;
  return (
    <article className="acov-block acov-programme" data-programme={name} data-testid={`account-overview-${name}`}>
      <Text as="h3" variant="heading" className="acov-block__head">
        {title}{' '}
        <span className="acov-block__state" data-state>
          {state}
        </span>
      </Text>
      <Text variant="body" className="acov-muted">
        {body}
      </Text>
      {shown ? (
        <a className="acov-link" href={shown.href}>
          {shown.label}
        </a>
      ) : null}
    </article>
  );
}

function MarginMode({ summary }: { summary: VenueAccountSummary }) {
  const { t } = accountOverviewCopy.useCopy();
  const state =
    summary.marginMode === 'cross' ? t('marginCross') : summary.marginMode === 'isolated' ? t('marginIsolated') : t('marginNotReported');
  return (
    <Programme
      name="margin-mode"
      title={t('marginModeTitle')}
      state={state}
      body={t('marginModeBody')}
      action={{ label: t('marginModeAction'), href: '/uc/trading-permissions' }}
    />
  );
}

function MarginHealth({ summary }: { summary: VenueAccountSummary }) {
  const { t } = accountOverviewCopy.useCopy();
  const cross = summary.cross ?? null;
  if (!cross) return <Programme name="margin-health" title={t('healthTitle')} state={t('healthNoCross')} body={t('healthNoCrossBody')} />;
  const body = cross.marginRatio.known
    ? t('healthBody', { ratio: displayAmount(cross.marginRatio.value), rule: cross.rule })
    : t('healthBodyNoRatio', { rule: cross.rule });
  return (
    <Programme
      name="margin-health"
      title={t('healthTitle')}
      state={cross.state === 'healthy' ? t('healthHealthy') : t('healthCall')}
      body={body}
    />
  );
}

function Perps({ count }: { count: number | null }) {
  const { t } = accountOverviewCopy.useCopy();
  const state = count === null ? t('perpsUnread') : count === 0 ? t('perpsNone') : t('perpsOpen', { count: String(count) });
  return (
    <Programme
      name="perps"
      title={t('perpsTitle')}
      state={state}
      body={t('perpsBody')}
      action={{ label: t('perpsAction'), href: '/trade/perps' }}
    />
  );
}
