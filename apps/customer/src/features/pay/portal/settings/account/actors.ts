import { accountCopy } from './copy';

const OPERATOR_IDS = new Set(['intafaced', 'system', 'operator', 'founder', 'admin:compliance']);

export function actorName(actorId: string, me: string | null, names: ReadonlyMap<string, string>): string {
  if (me && actorId === me) return accountCopy.t('actorYou');
  if (OPERATOR_IDS.has(actorId) || actorId.startsWith('op:') || actorId.startsWith('founder:')) return accountCopy.t('actorIntafaced');
  return names.get(actorId) ?? accountCopy.t('actorUnknown');
}
