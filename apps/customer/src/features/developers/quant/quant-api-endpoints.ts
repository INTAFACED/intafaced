export type QuantApiEndpoint = {
  method: 'GET' | 'POST';
  path: string;
  procedure?: string;
  scope: 'quant:read' | 'quant:run' | 'trade:read' | 'trade:write';
  what: 'epList' | 'epGet' | 'epHistory' | 'epResult' | 'epReport' | 'epStart' | 'epLiveRuns' | 'epStop' | 'epLiquidate';
};

const quant = (method: 'GET' | 'POST', procedure: string, scope: 'quant:read' | 'quant:run', what: QuantApiEndpoint['what']) => ({
  method,
  path: `/api/quant/trpc/${procedure}`,
  procedure,
  scope,
  what,
});

export const QUANT_API_ENDPOINTS: readonly QuantApiEndpoint[] = [
  quant('GET', 'studio.list', 'quant:read', 'epList'),
  quant('GET', 'studio.get', 'quant:read', 'epGet'),
  quant('GET', 'backtest.history', 'quant:read', 'epHistory'),
  quant('GET', 'backtest.result', 'quant:read', 'epResult'),
  quant('GET', 'backtest.report', 'quant:read', 'epReport'),
  quant('POST', 'backtest.start', 'quant:run', 'epStart'),
  { method: 'GET', path: '/api/v1/quant/live-runs', scope: 'trade:read', what: 'epLiveRuns' },
  { method: 'POST', path: '/api/v1/quant/live-runs/:id/stop', scope: 'trade:write', what: 'epStop' },
  { method: 'POST', path: '/api/v1/quant/live-runs/:id/liquidate', scope: 'trade:write', what: 'epLiquidate' },
];
