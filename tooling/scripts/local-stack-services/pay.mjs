export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'pay',
  env: () => ({
    ...c('svc-pay', PORTS.pay),
    DATABASE_URL: dbUrl('svc_pay', secrets),
    IDENTITY_URL: urlOf('identity'),
    IDENTITY_ADMISSION_SECRET: secrets.payAdmission,
    PAY_WITHDRAWAL_LIMITS: 'required',
  }),
});
