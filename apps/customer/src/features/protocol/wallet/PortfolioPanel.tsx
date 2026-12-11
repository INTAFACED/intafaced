import { useMemo, useState, type ReactNode } from 'react';
import type { ProtocolPortfolio } from '@intafaced/contracts/protocol-portfolio';
import { PRICE_SETTINGS_UNSET } from '@intafaced/contracts/protocol-swap';
import { usePreferences } from '../../../shared/preferences';
import { localeDateTime } from '@intafaced/i18n/display';
import { ChipGroup, Fail, Figures, Key, Note, Panel, PLine, Row, Rows, Skel, Table, TableMark, type TableColumn } from '@intafaced/ui/app';
import { isVerifyFirst } from '../../../shared/api';
import { useFailureWords } from '../../../shared/failure-words';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { Failure, Loading } from '../volt/parts';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { portfolioCopy, type PortfolioTranslate } from './portfolio-copy';
import { tokenAmount, usdDisplay } from './portfolio-format';
import { usePolled } from './use-polled';
import { conventionPath } from './portfolio-paths';
import { useWallet } from './WalletProvider';

const READ_EVERY_MS = 3_000;

const PNL_CONVENTIONS = ['pnl', 'drawdown', 'prices', 'entry'] as const;
const holdingPath = (token: string) => `/wallet/tokens/${token.toLowerCase()}`;

export function usePortfolio() {
  const wallet = useWallet();
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const connected = wallet.status === 'connected' && wallet.address && wallet.guard?.ok !== false ? wallet.address : null;
  const read = usePolled(
    (signal) => (connected ? api.portfolio(connected, signal) : Promise.resolve(null)),
    `wallet:portfolio:${connected?.toLowerCase() ?? 'none'}`,
    READ_EVERY_MS,
  );
  return { connected, ...read };
}

export function ReadState({
  failure,
  retry,
  t,
}: {
  failure: Parameters<typeof Failure>[0]['result'] | null;
  retry: () => void;
  t: PortfolioTranslate;
}): ReactNode {
  if (!failure) return <Loading />;
  if (failure.code === PRICE_SETTINGS_UNSET)
    return (
      <p role="note" data-blocker="price_feed" data-code={PRICE_SETTINGS_UNSET}>
        {failure.message}
      </p>
    );
  return (
    <>
      <p className="lt-hint">{t('readFailed')}</p>
      <Failure result={failure} retry={retry} />
    </>
  );
}

type Portfolio = ReturnType<typeof usePortfolio>;
type PortfolioFailure = NonNullable<Portfolio['failure']>;

/** The wallet home's portfolio, in the APP system: the total, then Holdings, Profit and loss or Positions. */
export function PortfolioPanel({ portfolio, positions }: { portfolio: Portfolio; positions?: ReactNode }) {
  const { language } = usePreferences();
  const { t } = portfolioCopy.forLocale(language);
  const { connected, data, failure, reload } = portfolio;
  const [view, setView] = useState<'holdings' | 'pnl' | 'positions'>('holdings');
  return (
    <Panel title={t('portfolioTitle')} label={t('portfolioTitle')} count={data ? t('asOf', { block: data.blockNumber }) : undefined}>
      {!connected ? (
        <Note name={t('needsWallet')} />
      ) : !data ? (
        <PortfolioRead failure={failure} retry={reload} t={t} />
      ) : (
        <>
          <Totals data={data} t={t} />
          <ChipGroup
            label={t('portfolioTitle')}
            options={[
              { id: 'holdings', label: t('holdingsButton') },
              { id: 'pnl', label: t('pnlButton') },
              { id: 'positions', label: t('positionsButton') },
            ]}
            chosen={view}
            onChoose={setView}
          />
          {view === 'holdings' && <Holdings data={data} t={t} />}
          {view === 'pnl' && <ProfitAndLoss data={data} t={t} />}
          {view === 'positions' && (
            <section aria-label={t('positionsTitle')} data-wallet-view="positions">
              {positions}
            </section>
          )}
        </>
      )}
      <PLine ruled>{t('portfolioNote')}</PLine>
    </Panel>
  );
}

/** Waiting, a price setting that is not published, or a read that failed: the panel's one message. */
function PortfolioRead({ failure, retry, t }: { failure: PortfolioFailure | null; retry: () => void; t: PortfolioTranslate }) {
  if (!failure) return <Skel rows={2} label={t('portfolioTitle')} />;
  if (failure.code === PRICE_SETTINGS_UNSET)
    return (
      <div role="note" data-blocker="price_feed" data-code={PRICE_SETTINGS_UNSET}>
        <Note name={failure.message} />
      </div>
    );
  if (isVerifyFirst(failure)) return <VerifyFirstNote code={failure.code} />;
  return <PortfolioFailed failure={failure} retry={retry} t={t} />;
}

function PortfolioFailed({ failure, retry, t }: { failure: PortfolioFailure; retry: () => void; t: PortfolioTranslate }) {
  const words = useFailureWords(failure, true);
  return (
    <Fail
      name={t('readFailed')}
      sub={words.body}
      action={
        words.retry ? (
          <Key variant="quiet" onClick={retry}>
            {words.retry}
          </Key>
        ) : undefined
      }
    />
  );
}

function Totals({ data, t }: { data: ProtocolPortfolio; t: PortfolioTranslate }) {
  return (
    <>
      <Figures
        items={[
          { label: t('totalLabel'), value: <span data-testid="portfolio-total">{usdDisplay(data.totalUsd)}</span> },
          {
            label: t('asOf', { block: data.blockNumber }),
            value: <time dateTime={data.asOf}>{localeDateTime(new Date(data.asOf))}</time>,
          },
        ]}
      />
      {data.unpriced > 0 && (
        <p className="app-pline" role="note" data-unpriced={data.unpriced}>
          {t(data.unpriced === 1 ? 'noPriceNote_one' : 'noPriceNote_other', { count: String(data.unpriced) })}
        </p>
      )}
    </>
  );
}

type HoldingColumn = 'token' | 'balance' | 'price' | 'value';

function Holdings({ data, t }: { data: ProtocolPortfolio; t: PortfolioTranslate }) {
  const columns = [
    { id: 'token', label: t('hdr_token'), start: true },
    { id: 'balance', label: t('hdr_balance') },
    { id: 'price', label: t('hdr_price') },
    { id: 'value', label: t('hdr_value') },
  ] as const satisfies readonly TableColumn<HoldingColumn>[];
  return (
    <div className="app-walletholdings" role="region" aria-label={t('holdingsLabel')} tabIndex={0}>
      {data.holdings.length === 0 ? (
        <Note name={t('holdingsEmpty')} />
      ) : (
        <Table
          label={t('holdingsLabel')}
          columns={columns}
          rows={data.holdings.map((row) => ({
            id: row.token,
            cells: {
              token: (
                <TableMark>
                  <a className="app-link" href={holdingPath(row.token)}>
                    {row.name}
                  </a>{' '}
                  <span className="app-t2">{row.symbol}</span>
                </TableMark>
              ),
              balance: <span className="app-num">{tokenAmount(row.balance, row.decimals)}</span>,
              price: <span className="app-num">{row.usd === null ? t(`noPrice_${row.reason ?? 'no_route'}`) : usdDisplay(row.usd)}</span>,
              value: <span className="app-num">{row.valueUsd === null ? '—' : usdDisplay(row.valueUsd)}</span>,
            },
          }))}
        />
      )}
    </div>
  );
}

function ProfitAndLoss({ data, t }: { data: ProtocolPortfolio; t: PortfolioTranslate }) {
  return (
    <section aria-label={t('pnlTitle')} data-wallet-view="pnl">
      {data.pnl === null ? (
        <Note name={t('pnlNone')} />
      ) : (
        <Figures
          items={[
            { label: t('pnlLabel'), value: <span data-testid="pnl">{usdDisplay(data.pnl.usd)}</span> },
            {
              label: t('drawdownLabel'),
              value: (
                <span data-testid="max-drawdown">
                  {data.drawdown === null
                    ? t('drawdownNone')
                    : t('drawdownText', {
                        pct: data.drawdown.pct,
                        peak: usdDisplay(data.drawdown.peakUsd),
                        peakBlock: data.drawdown.peakBlock,
                        trough: usdDisplay(data.drawdown.troughUsd),
                        troughBlock: data.drawdown.troughBlock,
                      })}
                </span>
              ),
            },
          ]}
        />
      )}
      {data.pnl && (
        <p className="app-pline" data-testid="pnl-excludes">
          {t('pnlExcludes', {
            deposits: usdDisplay(data.pnl.depositsUsd),
            withdrawals: usdDisplay(data.pnl.withdrawalsUsd),
            block: data.pnl.sinceBlock,
          })}
        </p>
      )}
      <Rows label={t('conventionsLabel')}>
        {PNL_CONVENTIONS.map((id) => (
          <li key={id}>
            <Row size="one" name={t(`conv_${id}`)} href={conventionPath(id)} chevron />
          </li>
        ))}
      </Rows>
    </section>
  );
}
