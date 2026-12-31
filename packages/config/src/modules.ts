export const PLANES = ['fiat', 'protocol'] as const;
export type Plane = (typeof PLANES)[number];

export const PHASES = ['0', '1', '2', '3', '3P', '4', '4P', '5', '5P'] as const;
export type Phase = (typeof PHASES)[number];

export interface ModuleDef {
  readonly id: ModuleId;
  readonly service: string;
  readonly planes: readonly Plane[];
  readonly phase: Phase;
  readonly custodial: boolean;
}

export const MODULE_IDS = [
  'identity',
  'ledger',
  'token',
  'matching',
  'trade',
  'ws',
  'pay',
  'p2p',
  'blueprint',
  'bank',
  'launch',
  'academy',
  'market',
  'mining-pool',
  'agents',
  'core-ops',
  'notify',
  'support',
  'tax',
  'quant',
  'campaigns',
  'edge',
  'chain',
  'indexer',
  'bridge',
  'protocol',
  'dex',
  'lab',
  'follow',
  'personal-pay',
  'get-paid',
  'savings',
  'money',
  'onchain-desk',
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

export const MODULES: Readonly<Record<ModuleId, ModuleDef>> = {
  dex: { id: 'dex', service: 'svc-dex', planes: ['protocol'], phase: '5', custodial: false },
  edge: { id: 'edge', service: 'svc-edge', planes: ['fiat', 'protocol'], phase: '1', custodial: false },
  identity: { id: 'identity', service: 'svc-identity', planes: ['fiat', 'protocol'], phase: '1', custodial: false },
  ledger: { id: 'ledger', service: 'svc-ledger', planes: ['fiat'], phase: '1', custodial: true },
  token: { id: 'token', service: 'svc-token', planes: ['fiat', 'protocol'], phase: '1', custodial: true },

  matching: { id: 'matching', service: 'svc-matching', planes: ['fiat'], phase: '2', custodial: false },
  trade: { id: 'trade', service: 'svc-trade', planes: ['fiat'], phase: '2', custodial: true },
  ws: { id: 'ws', service: 'svc-ws', planes: ['fiat'], phase: '2', custodial: false },

  pay: { id: 'pay', service: 'svc-pay', planes: ['fiat'], phase: '3', custodial: true },
  p2p: { id: 'p2p', service: 'svc-p2p', planes: ['fiat', 'protocol'], phase: '3', custodial: true },

  blueprint: { id: 'blueprint', service: 'svc-blueprint', planes: ['fiat', 'protocol'], phase: '4', custodial: false },

  bank: { id: 'bank', service: 'svc-bank', planes: ['fiat'], phase: '5', custodial: true },
  launch: { id: 'launch', service: 'svc-launch', planes: ['fiat', 'protocol'], phase: '5', custodial: true },
  academy: { id: 'academy', service: 'svc-academy', planes: ['fiat', 'protocol'], phase: '5', custodial: false },
  market: { id: 'market', service: 'svc-market', planes: ['fiat'], phase: '5', custodial: true },
  'mining-pool': { id: 'mining-pool', service: 'svc-mining-pool', planes: ['fiat'], phase: '5', custodial: true },
  agents: { id: 'agents', service: 'svc-agents', planes: ['fiat', 'protocol'], phase: '5', custodial: false },
  'core-ops': { id: 'core-ops', service: 'svc-ops', planes: ['fiat'], phase: '5', custodial: false },
  notify: { id: 'notify', service: 'svc-notify', planes: ['fiat', 'protocol'], phase: '5', custodial: false },
  support: { id: 'support', service: 'svc-support', planes: ['fiat'], phase: '5', custodial: false },
  tax: { id: 'tax', service: 'svc-tax', planes: ['fiat'], phase: '5', custodial: false },
  quant: { id: 'quant', service: 'svc-quant', planes: ['fiat'], phase: '5', custodial: false },
  campaigns: { id: 'campaigns', service: 'svc-campaigns', planes: ['fiat'], phase: '5', custodial: false },

  chain: { id: 'chain', service: 'svc-chain', planes: ['protocol'], phase: '4P', custodial: false },
  indexer: { id: 'indexer', service: 'svc-indexer', planes: ['protocol'], phase: '3P', custodial: false },
  bridge: { id: 'bridge', service: 'svc-bridge', planes: ['fiat', 'protocol'], phase: '4P', custodial: true },
  protocol: { id: 'protocol', service: 'svc-protocol', planes: ['protocol'], phase: '3P', custodial: false },

  lab: { id: 'lab', service: 'svc-strategy-lab', planes: ['protocol'], phase: '5', custodial: false },
  follow: { id: 'follow', service: 'svc-follow', planes: ['protocol'], phase: '5', custodial: false },
  'personal-pay': { id: 'personal-pay', service: 'svc-personal-pay', planes: ['protocol'], phase: '5', custodial: false },
  'get-paid': { id: 'get-paid', service: 'svc-get-paid', planes: ['protocol'], phase: '5', custodial: false },
  savings: { id: 'savings', service: 'svc-savings', planes: ['protocol'], phase: '5', custodial: false },
  money: { id: 'money', service: 'svc-money', planes: ['protocol'], phase: '5', custodial: false },
  'onchain-desk': { id: 'onchain-desk', service: 'svc-onchain-desk', planes: ['protocol'], phase: '5', custodial: false },
};

export function isModuleId(value: string): value is ModuleId {
  return (MODULE_IDS as readonly string[]).includes(value);
}

export function moduleDef(id: ModuleId): ModuleDef {
  return MODULES[id];
}

export function protocolPlaneOnlyModules(): ModuleDef[] {
  return Object.values(MODULES).filter((m) => m.planes.length === 1 && m.planes[0] === 'protocol');
}
