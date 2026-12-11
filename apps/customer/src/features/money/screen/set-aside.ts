import { add, dec, str } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import type { LockSplit } from './portfolio-source';
import type { moneyCopy } from './copy';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

export type SetAsideWhat =
  | { kind: 'order'; id: string }
  | { kind: 'withdrawal'; id: string }
  | { kind: 'hold' | 'escrow' | 'stake' | 'collateral'; purpose: string }
  | { kind: 'other'; lock: string; purpose: string };

export interface SetAsideLine {
  what: SetAsideWhat;
  amount: Decimal;
}

const NAMED_LOCKS = new Set(['hold', 'escrow', 'stake', 'collateral']);

export function setAsideWhat(lock: string, purpose: string): SetAsideWhat {
  if (lock === 'hold') {
    const order = /^order:(.+)$/.exec(purpose);
    if (order) return { kind: 'order', id: order[1]! };
    const withdrawal = /^withdraw:(.+)$/.exec(purpose);
    if (withdrawal) return { kind: 'withdrawal', id: withdrawal[1]! };
  }
  return NAMED_LOCKS.has(lock) ? { kind: lock as 'hold' | 'escrow' | 'stake' | 'collateral', purpose } : { kind: 'other', lock, purpose };
}

export function setAsideLines(split: LockSplit | undefined): SetAsideLine[] {
  if (!split) return [];
  return split.claims
    .map((claim) => ({ what: setAsideWhat(claim.kind, claim.purpose), amount: claim.amount, key: `${claim.kind}:${claim.purpose}` }))
    .sort((a, b) => {
      const x = dec(a.amount) ?? 0n;
      const y = dec(b.amount) ?? 0n;
      return x === y ? a.key.localeCompare(b.key) : x > y ? -1 : 1;
    })
    .map(({ what, amount }) => ({ what, amount }));
}

export const shortId = (id: string) => (id.length > 8 ? id.slice(0, 8) : id);

export function setAsideSum(split: LockSplit, total: Decimal): { setAside: Decimal; adds: boolean } | null {
  const available = dec(split.available);
  const whole = dec(total);
  const claims = split.claims.map((claim) => dec(claim.amount));
  if (available === null || whole === null || claims.some((amount) => amount === null)) return null;
  const setAside = claims.reduce<bigint>((sum, amount) => add(sum, amount!), 0n);
  return { setAside: str(setAside), adds: add(available, setAside) === whole };
}

export function setAsideLabel(what: SetAsideWhat, copy: Copy): string {
  switch (what.kind) {
    case 'order':
      return copy.t('Set aside order', { id: shortId(what.id) });
    case 'withdrawal':
      return copy.t('Set aside withdrawal', { id: shortId(what.id) });
    case 'hold':
      return copy.t('Set aside hold');
    case 'escrow':
      return copy.t('Set aside escrow');
    case 'stake':
      return copy.t('Set aside stake');
    case 'collateral':
      return copy.t('Set aside collateral');
    case 'other':
      return copy.t('Set aside other');
  }
}

export function setAsideRef(what: SetAsideWhat): string | undefined {
  if (what.kind === 'order' || what.kind === 'withdrawal') return what.id;
  const ref = what.kind === 'other' ? `${what.lock} ${what.purpose}`.trim() : what.purpose;
  return ref === '' ? undefined : ref;
}
