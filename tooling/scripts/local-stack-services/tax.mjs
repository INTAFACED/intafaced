export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'tax',
  rust: true,
  env: () => ({
    ...c('svc-tax', PORTS.tax),
    LEDGER_URL: urlOf('ledger'),
    TRADE_URL: urlOf('trade'),
    BANK_URL: urlOf('bank'),
    TAX_DEPOSIT_BASIS: 'customer',
    DATABASE_URL: dbUrl('svc_tax', secrets),
  }),
});
