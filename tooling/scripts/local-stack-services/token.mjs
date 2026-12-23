export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'token',
  env: () => ({
    ...c('svc-token', PORTS.token),
    DATABASE_URL: dbUrl('svc_token', secrets),
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
  }),
});
