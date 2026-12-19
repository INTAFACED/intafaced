const refundPolicy = () => (process.env.LOCAL_STACK_MARKET_REFUND_POLICY === 'off' ? {} : { MARKET_REFUND_POLICY: 'seller_full' });
const signalCriteria = () =>
  process.env.LOCAL_STACK_MARKET_SIGNAL_CRITERIA === 'off'
    ? {}
    : { MARKET_SIGNAL_PROVIDER_MIN_TIER: 'full', MARKET_SIGNAL_PROVIDER_MIN_FILLS: '1' };

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'market',
  env: () => ({
    ...c('svc-market', PORTS.market),
    DATABASE_URL: dbUrl('svc_market', secrets),
    TOKEN_URL: urlOf('token'),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    MARKET_HOUSE_COMMISSION_BPS: process.env.LOCAL_STACK_MARKET_COMMISSION_BPS || '100',
    MARKET_PURCHASE_HOLD: 'on',
    MARKET_REFUND_WINDOW_SECONDS: '120',
    MARKET_RELEASE_SWEEP_SECONDS: '5',
    ...refundPolicy(),
    ...signalCriteria(),
  }),
});
