import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { P2P_DISPUTES_CONTRACT_RULING, P2P_DISPUTES_GET } from '@intafaced/contracts/p2p-disputes-procedures';
import { isRecord } from '@intafaced/contracts/guards';
import type { RefusalView } from '@/lib/refusal-copy';

export type DisputeCase = ProcedureOutput<typeof P2P_DISPUTES_GET>;
export type ContractRuling = NonNullable<ProcedureOutput<typeof P2P_DISPUTES_CONTRACT_RULING>['contract']>;
export type RulingCall = NonNullable<ContractRuling['call']>;

export type DisputeFile =
  | { readonly ok: true; readonly dispute: DisputeCase; readonly contract: ContractRuling | null }
  | { readonly ok: false; readonly refusal: RefusalView };

const isDisputeFile = (body: unknown): body is DisputeFile =>
  isRecord(body) && (body.ok === true ? isRecord(body.dispute) : body.ok === false && isRecord(body.refusal));

export async function fetchDisputeFile(tradeId: string, signal?: AbortSignal): Promise<DisputeFile | null> {
  try {
    const res = await fetch(`/api/p2p-ops/ruling?trade=${encodeURIComponent(tradeId)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
    const body: unknown = await res.json();
    return isDisputeFile(body) ? body : null;
  } catch {
    return null;
  }
}

export function evidenceLines(item: unknown): readonly string[] {
  if (!isRecord(item)) return [typeof item === 'string' ? item : JSON.stringify(item)];
  return Object.entries(item).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
}

export type RulingStep = 'ledger' | 'rule' | 'sign' | 'done' | 'not_disputed';

export function rulingStep(contract: ContractRuling | null): RulingStep {
  if (contract === null) return 'ledger';
  if (contract.state === 'released' || contract.state === 'refunded') return 'done';
  if (contract.state !== 'disputed') return 'not_disputed';
  return contract.ruling === null ? 'rule' : 'sign';
}
