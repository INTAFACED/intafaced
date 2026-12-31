/** What a loan's press asked for: the only words the wallet may sign for it, and the note that outlives the page until the answer is there. */
import { dec } from '../../../../data/decimal';
import type { VenueIntent } from '../../../../features/trade/venue-api';

export type Asked = Extract<VenueIntent, { kind: 'borrow' | 'repay' }>;
/** What was signed and has no answer, so the same wish is never made a second time under another name. */
export interface Open {
  readonly does: Asked['kind'];
  readonly amount: string;
  readonly key: string;
}
type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (raw: unknown): Fields => (typeof raw === 'object' && raw !== null ? { ...raw } : {});
const isKind = (raw: unknown): raw is Asked['kind'] => raw === 'borrow' || raw === 'repay';

export function openOf(raw: unknown): Open | null {
  const { does, amount, key } = fieldsOf(raw);
  return isKind(does) && typeof amount === 'string' && typeof key === 'string' && key !== '' ? { does, amount, key } : null;
}

const same = (a: unknown, b: string): boolean => typeof a === 'string' && dec(a) !== null && dec(a) === dec(b);
const only = (fields: Fields, names: readonly string[]): boolean => Object.keys(fields).every((name) => names.includes(name));

/**
 * Whether the words the wallet is handed are the ones the person read. A service of ours that is wrong, or taken over, gets no signature. A field we don't
 * know is a no too: nobody read it.
 */
export function isAsked(typedData: unknown, intent: Asked, owner: string): boolean {
  const message = fieldsOf(fieldsOf(typedData).message);
  let raw: unknown;
  try {
    raw = JSON.parse(typeof message.payload === 'string' ? message.payload : '');
  } catch {
    return false;
  }
  const said = fieldsOf(raw),
    behind = fieldsOf(said.behind);
  return (
    typeof message.owner === 'string' &&
    message.owner.toLowerCase() === owner.toLowerCase() &&
    message.subAccount === '' &&
    message.kind === intent.kind &&
    said.kind === intent.kind &&
    said.asset === intent.asset &&
    same(said.amount, intent.amount) &&
    said.moveKey === intent.moveKey &&
    only(said, ['kind', 'asset', 'amount', 'behind', 'moveKey', 'expiresAfter']) &&
    // Until when it may land. It can only make less of it.
    (said.expiresAfter === undefined || (typeof said.expiresAfter === 'string' && /^\d+$/.test(said.expiresAfter))) &&
    (intent.kind === 'borrow'
      ? behind.asset === intent.behind.asset && same(behind.most, intent.behind.most) && only(behind, ['asset', 'most'])
      : said.behind === undefined)
  );
}
