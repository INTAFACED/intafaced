import { NAVIGATOR_TRADE_REFUSALS, type NavigatorOrder, type NavigatorTrading } from '@intafaced/contracts/agents-onchain';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Tag, Text } from '@intafaced/ui/lit';
import { useApi } from '../session';
import { formatUnits, utcTime } from '../protocol';
import { navigatorOnchainCopy } from './navigator-onchain-copy';
import { FailureNote } from './volt-parts';
import { AGENTS_NAVIGATOR_TRADING, AGENTS_NAVIGATOR_ORDERS } from '@intafaced/contracts/agents-navigator-procedures';

type T = ReturnType<typeof navigatorOnchainCopy.forLocale>['t'];
type PlainKey =
  | 'order_sending'
  | 'order_sent'
  | 'order_filled'
  | 'order_reverted'
  | 'order_failed'
  | 'refused_money_out'
  | 'refused_over_cap'
  | 'refused_no_live_key'
  | 'refused_unparsed'
  | 'refused_cap_unit'
  | 'refused_out_of_scope'
  | 'refused_market_unset'
  | 'refused_unquoted'
  | 'refused_rail_crypto'
  | 'refused_not_yours'
  | 'refused_unproven'
  | 'refused_other';
const eth = (wei: string) => formatUnits(BigInt(wei), 18, 18);

export function useNavigatorTrading(revision: number) {
  const api = useApi();
  return useResource((signal) => api.call(AGENTS_NAVIGATOR_TRADING, undefined, { signal }), `navigator-trading:${revision}`);
}

export function NavigatorCapLine({ trading }: { trading: NavigatorTrading | null }) {
  const { t } = navigatorOnchainCopy.useCopy();
  if (!trading) return null;
  if (!trading.key) return <p className="lt-muted">{t('capNoKey')}</p>;
  return (
    <p role="note" data-testid="navigator-cap">
      {t('capLine', { cap: eth(trading.key.capWei), spent: eth(trading.key.spentWei), left: eth(trading.key.leftWei) })}
    </p>
  );
}

const STATUS_WORDS: Record<NavigatorOrder['status'], PlainKey> = {
  sending: 'order_sending',
  sent: 'order_sent',
  filled: 'order_filled',
  reverted: 'order_reverted',
  failed: 'order_failed',
};

function OrderFacts({ order, t }: { order: NavigatorOrder; t: T }) {
  return (
    <dl>
      <dt>{t('orderAsk')}</dt>
      <dd lang="und">{order.text}</dd>
      <dt>{t('orderTrade')}</dt>
      <dd className="lt-num">
        {t('orderTradeValue', {
          amount: eth(order.amountInWei),
          from: order.tokenInSymbol,
          to: order.tokenOutSymbol,
          min: eth(order.minOutWei),
        })}
      </dd>
      <dt>{t('orderStatus')}</dt>
      <dd data-order-status={order.status}>{t(STATUS_WORDS[order.status])}</dd>
      <dt>{t('orderTx')}</dt>
      <dd className="lt-num">{order.txHash ? <code lang="zxx">{order.txHash}</code> : t('orderNoTx')}</dd>
      <dt>{t('orderPlaced')}</dt>
      <dd className="lt-num">{utcTime(order.createdAt)}</dd>
    </dl>
  );
}

export function NavigatorOrderView({ order }: { order: NavigatorOrder }) {
  const { t } = navigatorOnchainCopy.useCopy();
  return (
    <section aria-label={t('orderTitle')} className="lt-stack">
      <Text as="h4" variant="label">
        {t('orderTitle')}
      </Text>
      <p>
        <Tag tone="neutral" data-placed-by={order.placedBy}>
          {t('byAssistant')}
        </Tag>
      </p>
      <OrderFacts order={order} t={t} />
      <p className="lt-muted">{t('orderInsideCap')}</p>
    </section>
  );
}

const REFUSAL_WORDS: Record<string, PlainKey> = {
  'agents.navigator_money_out_forbidden': 'refused_money_out',
  'agents.navigator_trade_over_cap': 'refused_over_cap',
  'agents.navigator_no_live_key': 'refused_no_live_key',
  'agents.navigator_trade_unparsed': 'refused_unparsed',
  'agents.navigator_trade_cap_unit': 'refused_cap_unit',
  'agents.navigator_trade_out_of_scope': 'refused_out_of_scope',
  'agents.navigator_market_unset': 'refused_market_unset',
  'agents.navigator_trade_unquoted': 'refused_unquoted',
  'rail.crypto': 'refused_rail_crypto',
  'agents.navigator_account_not_yours': 'refused_not_yours',
  'agents.navigator_account_unproven': 'refused_unproven',
};
const TRADE_CODES: ReadonlySet<string> = new Set([...NAVIGATOR_TRADE_REFUSALS, 'rail.crypto']);
const isNavigatorTradeRefusal = (failure: Extract<ApiResult<unknown>, { ok: false }>) =>
  TRADE_CODES.has(failure.message) || (failure.code !== undefined && TRADE_CODES.has(failure.code));

export function NavigatorTradeRefusalView({
  failure,
  trading,
}: {
  failure: Extract<ApiResult<unknown>, { ok: false }>;
  trading: NavigatorTrading | null;
}) {
  const { t } = navigatorOnchainCopy.useCopy();
  if (!isNavigatorTradeRefusal(failure)) return <FailureNote result={failure} />;
  const code = TRADE_CODES.has(failure.message) ? failure.message : failure.code!;
  const key = trading?.key ?? null;
  return (
    <section aria-label={t('refusalTitle')} className="lt-stack">
      <Text as="h4" variant="label">
        {t('refusalTitle')}
      </Text>
      <p role="alert" data-refusal-code={code}>
        {code === 'agents.navigator_trade_over_cap' && key
          ? t('refused_over_cap_named', { cap: eth(key.capWei), left: eth(key.leftWei) })
          : t(REFUSAL_WORDS[code] ?? 'refused_other')}{' '}
        <code lang="zxx">({code})</code>
      </p>
      <p className="lt-muted">{t('refusalNothingSigned')}</p>
    </section>
  );
}

export function NavigatorOrders({ sessionId, revision = 0 }: { sessionId: string; revision?: number }) {
  const { t } = navigatorOnchainCopy.useCopy();
  const api = useApi();
  const { resource, reload } = useResource(
    (signal) => api.call(AGENTS_NAVIGATOR_ORDERS, { sessionId }, { signal }),
    `navigator-orders:${sessionId}:${revision}`,
  );
  return (
    <div className="lt-stack" data-testid="navigator-orders">
      <Text as="h4" variant="label">
        {t('ordersTitle')}
      </Text>
      {resource.status === 'loading' ? (
        <p role="status">{t('reading')}</p>
      ) : resource.status === 'failed' ? (
        <FailureNote result={resource.failure} retry={reload} />
      ) : resource.data.orders.length === 0 ? (
        <p className="lt-muted">{t('ordersEmpty')}</p>
      ) : (
        <ul>
          {resource.data.orders.map((order) => (
            <li key={order.id} data-order-key={order.orderKey}>
              <Tag tone="neutral" data-placed-by={order.placedBy}>
                {t('byAssistant')}
              </Tag>
              <OrderFacts order={order} t={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
