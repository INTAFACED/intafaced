import { MODULES, MODULE_IDS, isModuleId, type ModuleId } from './modules.js';

export type MoneyKillControl =
  | {
      readonly kind: 'edge-module';
      readonly module: ModuleId;
    }
  | {
      readonly kind: 'ledger-freeze';
      readonly surface: '/admin/ledger/freeze';
    }
  | {
      readonly kind: 'via-sibling';
      readonly module: ModuleId;
      readonly haltVia: ModuleId;
      readonly note: string;
    }
  | {
      readonly kind: 'not-deployed';
      readonly module: ModuleId;
      readonly note: string;
    };

export interface MoneyPublicDoor {
  readonly id: string;
  readonly module: ModuleId;
  readonly method: 'POST' | 'DELETE' | 'PUT' | 'PATCH';
  readonly path: string;
  readonly what: string;
  readonly control: MoneyKillControl;
}

export const MONEY_KILL_RESIDUAL_DOOR_IDS = [
  'trade.convert.execute',
  'trade.otc.accept',
  'trade.otc.settle',
  'trade.algo.createTwap',
  'trade.copy.follow',
  'trade.copy.planMirror',
  'trade.copy.settleFeeShare',
  'pay.payment.create',
  'pay.payment.authorize',
  'pay.payment.capture',
  'pay.settlement.run',
  'pay.settlement.payout',
  'pay.deposit.credit',
  'pay.withdrawal.create',
  'pay.public.payments.create',
  'pay.public.payments.capture',
  'bank.earn.withdraw',
  'bank.spaces.create',
  'bank.loans.open',
  'p2p.disputes.open',
  'token.unstake',
  'token.recordBuyback',
  'agents.session.open',
  'agents.run.complete',
] as const;

export const MONEY_PUBLIC_DOORS: readonly MoneyPublicDoor[] = [
  {
    id: 'trade.trpc.create',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/orders.create',
    what: 'place a spot/futures order over tRPC',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.stream.token',
    module: 'trade',
    method: 'POST',
    path: '/api/v1/stream/token',
    what: 'mint a short-lived stream token for the private trading stream (J-developer-09 #2)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.ccxt.create',
    module: 'trade',
    method: 'POST',
    path: '/api/v1/orders',
    what: 'place an order over the public CCXT REST contract',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.ccxt.positions',
    module: 'trade',
    method: 'POST',
    path: '/api/v1/positions',
    what: 'open a futures position (new risk)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.convert.execute',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/convert.execute',
    what: 'execute a convert (instant swap commitment)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.otc.accept',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/otc.accept',
    what: 'accept an OTC quote (new risk)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.otc.settle',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/otc.settle',
    what: 'settle an OTC trade (moves value)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.algo.createTwap',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/algo.createTwap',
    what: 'schedule a TWAP algo (future places)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.copy.follow',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/copy.follow',
    what: 'follow a copy-trading leader (mirror risk)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.copy.planMirror',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/copy.planMirror',
    what: 'plan a copy mirror place',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'trade.copy.settleFeeShare',
    module: 'trade',
    method: 'POST',
    path: '/api/trade/trpc/copy.settleFeeShare',
    what: 'settle copy fee-share (moves value)',
    control: { kind: 'edge-module', module: 'trade' },
  },
  {
    id: 'pay.checkout.open',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/checkout.open',
    what: 'open a hosted checkout session (takes money)',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.merchant.create',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/merchant.create',
    what: 'create a merchant that can accept payments',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.payment.create',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/payment.create',
    what: 'create a merchant payment intent',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.payment.authorize',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/payment.authorize',
    what: 'authorize a payment (holds funds)',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.payment.capture',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/payment.capture',
    what: 'capture an authorized payment',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.settlement.run',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/settlement.run',
    what: 'run a merchant settlement window',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.settlement.payout',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/settlement.payout',
    what: 'payout a settlement off-platform',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.deposit.credit',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/deposit.credit',
    what: 'credit a user deposit into the book',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.withdrawal.create',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/trpc/withdrawal.create',
    what: 'withdraw user balance off-platform (edge prefix is pay)',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.public.payments.create',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/v1/payments',
    what: 'create a payment over the public Pay REST contract',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'pay.public.payments.capture',
    module: 'pay',
    method: 'POST',
    path: '/api/pay/v1/payments/pay_example/capture',
    what: 'capture a payment over the public Pay REST contract',
    control: { kind: 'edge-module', module: 'pay' },
  },
  {
    id: 'bank.earn.deposit',
    module: 'bank',
    method: 'POST',
    path: '/api/bank/trpc/earn.deposit',
    what: 'deposit into an earn pool (moves value)',
    control: { kind: 'edge-module', module: 'bank' },
  },
  {
    id: 'bank.earn.withdraw',
    module: 'bank',
    method: 'POST',
    path: '/api/bank/trpc/earn.withdraw',
    what: 'withdraw from an earn pool',
    control: { kind: 'edge-module', module: 'bank' },
  },
  {
    id: 'bank.transfers.schedule',
    module: 'bank',
    method: 'POST',
    path: '/api/bank/trpc/transfers.schedule',
    what: 'schedule a standing transfer',
    control: { kind: 'edge-module', module: 'bank' },
  },
  {
    id: 'bank.spaces.create',
    module: 'bank',
    method: 'POST',
    path: '/api/bank/trpc/spaces.create',
    what: 'create a bank space that can hold value',
    control: { kind: 'edge-module', module: 'bank' },
  },
  {
    id: 'bank.loans.open',
    module: 'bank',
    method: 'POST',
    path: '/api/bank/trpc/loans.open',
    what: 'open a collateralized loan (new debt)',
    control: { kind: 'edge-module', module: 'bank' },
  },
  {
    id: 'p2p.trades.take',
    module: 'p2p',
    method: 'POST',
    path: '/api/p2p/trpc/trades.take',
    what: 'take a P2P offer (escrowLock)',
    control: { kind: 'edge-module', module: 'p2p' },
  },
  {
    id: 'p2p.offers.create',
    module: 'p2p',
    method: 'POST',
    path: '/api/p2p/trpc/offers.create',
    what: 'create a P2P offer',
    control: { kind: 'edge-module', module: 'p2p' },
  },
  {
    id: 'p2p.disputes.open',
    module: 'p2p',
    method: 'POST',
    path: '/api/p2p/trpc/disputes.open',
    what: 'open a P2P dispute (escrow path)',
    control: { kind: 'edge-module', module: 'p2p' },
  },
  {
    id: 'token.stake',
    module: 'token',
    method: 'POST',
    path: '/api/token/trpc/stake',
    what: 'open a stake (custodial lock)',
    control: { kind: 'edge-module', module: 'token' },
  },
  {
    id: 'token.unstake',
    module: 'token',
    method: 'POST',
    path: '/api/token/trpc/unstake',
    what: 'unstake (releases custodial lock)',
    control: { kind: 'edge-module', module: 'token' },
  },
  {
    id: 'token.mintEpoch',
    module: 'token',
    method: 'POST',
    path: '/api/token/trpc/mintEpoch',
    what: 'mint the next emission epoch',
    control: { kind: 'edge-module', module: 'token' },
  },
  {
    id: 'token.recordBuyback',
    module: 'token',
    method: 'POST',
    path: '/api/token/trpc/recordBuyback',
    what: 'record a buyback burn (treasury money path)',
    control: { kind: 'edge-module', module: 'token' },
  },
  {
    id: 'mining.submitShare',
    module: 'mining-pool',
    method: 'POST',
    path: '/api/mining/submitShare',
    what: 'submit an observed share for ledger-backed PPLNS payout',
    control: { kind: 'edge-module', module: 'mining-pool' },
  },
  {
    id: 'market.purchase',
    module: 'market',
    method: 'POST',
    path: '/api/market/trpc/purchase',
    what: 'purchase a marketplace listing',
    control: { kind: 'edge-module', module: 'market' },
  },
  {
    id: 'market.createListing',
    module: 'market',
    method: 'POST',
    path: '/api/market/trpc/createListing',
    what: 'create a paid marketplace listing',
    control: { kind: 'edge-module', module: 'market' },
  },
  {
    id: 'agents.session.open',
    module: 'agents',
    method: 'POST',
    path: '/api/agents/trpc/session.open',
    what: 'open a metered agent session (can bill)',
    control: { kind: 'edge-module', module: 'agents' },
  },
  {
    id: 'agents.run.complete',
    module: 'agents',
    method: 'POST',
    path: '/api/agents/trpc/run.complete',
    what: 'run a metered agent completion (bills usage)',
    control: { kind: 'edge-module', module: 'agents' },
  },
] as const;

export function edgeKillableMoneyModules(): readonly ModuleId[] {
  const out = new Set<ModuleId>();
  for (const door of MONEY_PUBLIC_DOORS) {
    if (door.control.kind === 'edge-module') out.add(door.control.module);
  }
  return MODULE_IDS.filter((id) => out.has(id));
}

export function moneyKillControlFor(module: ModuleId): MoneyKillControl {
  if (module === 'ledger') {
    return { kind: 'ledger-freeze', surface: '/admin/ledger/freeze' };
  }
  if (module === 'matching') {
    return {
      kind: 'via-sibling',
      module: 'matching',
      haltVia: 'trade',
      note: 'svc-matching has no browser door; halt trade to stop new risk at the edge',
    };
  }
  if (module === 'launch' || module === 'bridge') {
    return {
      kind: 'not-deployed',
      module,
      note: `${MODULES[module].service} has no live public door in this tree — residual, not pretend-killable`,
    };
  }
  if (edgeKillableMoneyModules().includes(module)) {
    return { kind: 'edge-module', module };
  }
  return {
    kind: 'not-deployed',
    module,
    note: `${module} is not a custodial money door on the shared kill surface`,
  };
}

export function assertCustodialMoneyKillsComplete(): readonly string[] {
  const failures: string[] = [];
  for (const id of MODULE_IDS) {
    if (!MODULES[id].custodial) continue;
    const control = moneyKillControlFor(id);
    if (control.kind === 'edge-module' && control.module !== id) {
      failures.push(`${id}: edge-module control must name itself`);
    }
    if (control.kind === 'ledger-freeze' && id !== 'ledger') {
      failures.push(`${id}: only ledger may use ledger-freeze`);
    }
    if (
      control.kind === 'not-deployed' &&
      (id === 'trade' || id === 'pay' || id === 'bank' || id === 'p2p' || id === 'token' || id === 'market')
    ) {
      failures.push(`${id}: live money module must not be classified not-deployed`);
    }
  }
  return failures;
}

export function assertMoneyKillResidualsPresent(): readonly string[] {
  const ids = new Set(MONEY_PUBLIC_DOORS.map((d) => d.id));
  const failures: string[] = [];
  for (const id of MONEY_KILL_RESIDUAL_DOOR_IDS) {
    if (!ids.has(id)) failures.push(`missing residual money door "${id}"`);
  }
  if (!edgeKillableMoneyModules().includes('agents')) {
    failures.push('agents must be edge-killable — metering bills from the shared kill surface');
  }
  return failures;
}

export interface MoneyEdgeUpstream {
  readonly prefix: string;
  readonly module: string;
}

export function moneyRouteKillModules(): readonly ModuleId[] {
  return MODULE_IDS.filter((id) => id === 'agents' || MODULES[id].custodial);
}

function pathUnderPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function longestMatchingPrefix(path: string, upstreams: readonly MoneyEdgeUpstream[]): MoneyEdgeUpstream | undefined {
  return [...upstreams].filter((u) => pathUnderPrefix(path, u.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
}

export function assertMoneyRoutesHaveKillMapping(upstreams: readonly MoneyEdgeUpstream[]): readonly string[] {
  const failures: string[] = [];
  if (upstreams.length === 0) {
    failures.push('no edge upstreams provided — money-route kill mapping would pass vacuously');
    return failures;
  }

  const moneyModules = new Set<string>(moneyRouteKillModules());

  for (const upstream of upstreams) {
    const knownModule = isModuleId(upstream.module);
    if (knownModule && !moneyModules.has(upstream.module)) continue;
    const control = knownModule ? moneyKillControlFor(upstream.module) : undefined;
    if (!control) {
      failures.push(`money route prefix "${upstream.prefix}" names unknown module "${upstream.module}" — no kill mapping`);
      continue;
    }
    if (control.kind === 'ledger-freeze') {
      failures.push(
        `money route prefix "${upstream.prefix}" maps to ledger — the book is halted at /admin/ledger/freeze, not an /api prefix`,
      );
      continue;
    }
    if (control.kind === 'not-deployed') {
      failures.push(
        `money route prefix "${upstream.prefix}" (module ${upstream.module}) is live on the edge but kill control is not-deployed — add a MONEY_PUBLIC_DOORS row and an edge-module mapping`,
      );
      continue;
    }
    if (control.kind === 'via-sibling') {
      failures.push(
        `money route prefix "${upstream.prefix}" (module ${upstream.module}) is live on the edge; halt via ${control.haltVia} is for services with no browser door`,
      );
      continue;
    }
    const covering = MONEY_PUBLIC_DOORS.filter((d) => d.module === upstream.module && pathUnderPrefix(d.path, upstream.prefix));
    if (covering.length === 0) {
      failures.push(
        `money route prefix "${upstream.prefix}" (module ${upstream.module}) has no kill mapping in MONEY_PUBLIC_DOORS — a new money door that is not in the catalogue cannot be proved killable from /admin/kill-switches`,
      );
    }
  }

  for (const door of MONEY_PUBLIC_DOORS) {
    if (door.control.kind !== 'edge-module') {
      failures.push(`money door "${door.id}" must use edge-module kill mapping (shared /admin/kill-switches surface)`);
      continue;
    }
    if (door.control.module !== door.module) {
      failures.push(`money door "${door.id}" kill mapping module ${door.control.module} !== door module ${door.module}`);
    }
    const match = longestMatchingPrefix(door.path, upstreams);
    if (!match) {
      failures.push(`money door "${door.id}" path ${door.path} matches no edge prefix — unmapped (will never hit the kill guard)`);
    } else if (match.module !== door.module) {
      failures.push(
        `money door "${door.id}" path ${door.path} resolves to prefix ${match.prefix} module ${match.module}, catalogue says ${door.module}`,
      );
    }
  }

  return failures;
}
