export default ({ c, secrets, dbUrl, PORTS, UNUSED }) => ({
  name: 'blueprint',
  env: () => ({
    ...c('svc-blueprint', PORTS.blueprint),
    DATABASE_URL: dbUrl('svc_blueprint', secrets),
    BLUEPRINT_ENGINE_MODE: 'http',
    BLUEPRINT_ENGINE_URL: UNUSED,
  }),
});
