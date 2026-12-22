export default ({ c, secrets, dbUrl, PORTS }) => ({
  name: 'pay',
  env: () => ({
    ...c('svc-pay', PORTS.pay),
    DATABASE_URL: dbUrl('svc_pay', secrets),
    PAY_WITHDRAWAL_LIMITS: 'required',
  }),
});
