import type { ModuleId } from '@intafaced/config';
import type { ReadData, ReadOutcome, ReadSpec } from '@/lib/ops-desk';

export const HEALTH_SOURCE_UNWIRED = 'ops.health_source_unwired';
export const HEALTH_SOURCE_UNAVAILABLE = 'ops.health_source_unavailable';

export interface Figure {
  readonly value: string | null;
  readonly note: string;
}

type Read = (id: string) => ReadData;

interface Sourced {
  readonly kind: 'sourced';
  readonly reads: readonly ReadSpec[];
  readonly volume: (read: Read) => Figure;
  readonly failures: (read: Read) => Figure;
  readonly oldest: (read: Read) => Figure;
}

interface Unwired {
  readonly kind: 'unwired';
  readonly blocker: string;
}

export interface HealthRowSpec {
  readonly module: ModuleId;
  readonly label: string;
  readonly desk: { readonly href: string; readonly label: string } | null;
  readonly source: Sourced | Unwired;
}

export type HealthRow =
  | {
      readonly module: ModuleId;
      readonly label: string;
      readonly desk: HealthRowSpec['desk'];
      readonly state: 'unwired';
      readonly blocker: string;
    }
  | {
      readonly module: ModuleId;
      readonly label: string;
      readonly desk: HealthRowSpec['desk'];
      readonly state: 'refused';
      readonly service: string;
      readonly message: string;
      readonly asOf: string | null;
    }
  | {
      readonly module: ModuleId;
      readonly label: string;
      readonly desk: HealthRowSpec['desk'];
      readonly state: 'read';
      readonly volume: Figure;
      readonly failures: Figure;
      readonly oldest: Figure;
      readonly asOf: string;
    };

const unwired = (module: ModuleId, label: string, desk: HealthRowSpec['desk'], blocker?: string): HealthRowSpec => ({
  module,
  label,
  desk,
  source: {
    kind: 'unwired',
    blocker:
      blocker ??
      'No operator read of this module’s volume, failures and oldest waiting item is wired to this board yet, so no count is shown.',
  },
});

const HEALTH_ROWS: readonly HealthRowSpec[] = [
  unwired('identity', 'Identity', { href: '/accounts', label: 'Account controls' }),
  unwired('ledger', 'Ledger', { href: '/ledger', label: 'Ledger ops' }),
  unwired('token', 'Token', null),
  unwired('matching', 'Matching engine', { href: '/trade-ops/kill-switch', label: 'Trade desk' }),
  unwired('trade', 'Trade', { href: '/trade-ops/kill-switch', label: 'Trade desk' }),
  unwired('ws', 'Live feeds', null),
  unwired('pay', 'Merchant pay', { href: '/ledger', label: 'Ledger ops' }),
  unwired('p2p', 'P2P', null, 'No P2P service runs on this deployment, so there is nothing to read.'),
  unwired('blueprint', 'Blueprint', null),
  unwired('bank', 'Bank', { href: '/bank-ops', label: 'Bank ops' }),
  unwired('launch', 'Launch', null),
  unwired('academy', 'Academy', null),
  unwired('market', 'Market', null),
  unwired('mining-pool', 'Mining pool', null),
  unwired('agents', 'Agents', null),
  unwired('core-ops', 'Operations', null),
  unwired('notify', 'Notifications', null),
  unwired('support', 'Support', { href: '/support', label: 'Support queue' }),
  unwired('tax', 'Tax', null),
  unwired('quant', 'Quant', null),
  unwired('campaigns', 'Campaigns', null),
  unwired('edge', 'Edge', { href: '/', label: 'Module board' }),
  unwired('chain', 'Chain', null),
  unwired('indexer', 'Indexer', null),
  unwired('bridge', 'Bridge', null, 'No bridge service runs on this deployment, so there is nothing to read.'),
  unwired('protocol', 'Protocol', null),
  unwired('dex', 'DEX', null),
  unwired('lab', 'Strategy lab', null),
  unwired('follow', 'Follow a trader', null),
  unwired('personal-pay', 'Payments between people', null),
  unwired('get-paid', 'Get paid', null),
  unwired('money', 'What is promised out of a wallet', null),
  unwired('payouts', 'Payout desks in the app', null),
  unwired('savings', 'Dollars that wait and earn', null),
  unwired('onchain-desk', 'On-chain orders', null),
];

export function boardReads(rows: readonly HealthRowSpec[] = HEALTH_ROWS): ReadSpec[] {
  const seen = new Map<string, ReadSpec>();
  for (const row of rows) if (row.source.kind === 'sourced') for (const r of row.source.reads) seen.set(r.id, r);
  return [...seen.values()];
}

const SERVICE_OF: Partial<Record<ReadSpec['module'], string>> = {
  bank: 'svc-bank',
};

export function buildBoard(outcomes: Readonly<Record<string, ReadOutcome>>, rows: readonly HealthRowSpec[] = HEALTH_ROWS): HealthRow[] {
  return rows.map((row): HealthRow => {
    const base = { module: row.module, label: row.label, desk: row.desk };
    if (row.source.kind === 'unwired') return { ...base, state: 'unwired', blocker: row.source.blocker };
    const results = row.source.reads.map((r) => ({ spec: r, outcome: outcomes[r.id] }));
    const missing = results.find((r) => r.outcome === undefined);
    if (missing) {
      return {
        ...base,
        state: 'refused',
        service: SERVICE_OF[missing.spec.module] ?? missing.spec.module,
        message: 'This part was not read.',
        asOf: null,
      };
    }
    const failed = results.find((r) => r.outcome!.part.kind === 'failed');
    if (failed && failed.outcome!.part.kind === 'failed') {
      return {
        ...base,
        state: 'refused',
        service: SERVICE_OF[failed.spec.module] ?? failed.spec.module,
        message: failed.outcome!.part.message,
        asOf: failed.outcome!.asOf,
      };
    }
    const read: Read = (id) => {
      const part = outcomes[id]!.part;
      if (part.kind !== 'ok') throw new Error(`module health: ${id} is not ok`);
      return part.data;
    };
    const asOf = results.map((r) => r.outcome!.asOf).sort()[0]!;
    return {
      ...base,
      state: 'read',
      volume: row.source.volume(read),
      failures: row.source.failures(read),
      oldest: row.source.oldest(read),
      asOf,
    };
  });
}
