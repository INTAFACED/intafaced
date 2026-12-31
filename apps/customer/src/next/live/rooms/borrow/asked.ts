/** What a loan's press asked for: the only words the wallet may sign for it, and the note that outlives the page until the answer is there. */
import { signedBorrow, signedPayBack } from '@intafaced/contracts/signed-close';
import { dec } from '../../../../data/decimal';
import type { VenueIntent } from '../../../../features/trade/venue-api';

type Kind = 'borrow' | 'repay';
/** The exchange with play money. Nowhere else is anything lent. */
const PRACTICE = 'intafaced-practice';
export type Asked = Extract<VenueIntent, { kind: Kind }>;
/** What was signed and has no answer, so the same wish is never made a second time under another name. */
export interface Open {
  readonly does: Kind;
  readonly amount: string;
  readonly key: string;
}
type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (raw: unknown): Fields => (typeof raw === 'object' && raw !== null ? { ...raw } : {});
const isKind = (raw: unknown): raw is Kind => raw === 'borrow' || raw === 'repay';

export function openOf(raw: unknown): Open | null {
  const { does, amount, key } = fieldsOf(raw);
  return isKind(does) && typeof amount === 'string' && typeof key === 'string' && key !== '' ? { does, amount, key } : null;
}

const same = (a: unknown, b: string): boolean => typeof a === 'string' && dec(a) !== null && dec(a) === dec(b);

/**
 * Whether the words the wallet is handed are the ones the person read. A service of ours that is wrong, or taken over, gets no signature: only the practice
 * exchange's own form counts, field by field (`signed-close.ts`), and a field nobody knows makes it something else.
 */
export function isAsked(typedData: unknown, intent: Asked, owner: string): boolean {
  const { domain, types, primaryType, message } = fieldsOf(typedData),
    typed = { domain, types, primaryType, message },
    lent = intent.kind === 'borrow' ? signedBorrow(typed, owner) : null,
    said = lent ?? (intent.kind === 'repay' ? signedPayBack(typed, owner) : null);
  if (
    !said ||
    said.venue !== PRACTICE ||
    said.asset !== intent.asset ||
    !same(said.amount, intent.amount) ||
    said.moveKey !== intent.moveKey ||
    said.changes !== intent.changes
  )
    return false;
  return (
    intent.kind === 'repay' ||
    (lent !== null && lent.behind.asset === intent.behind.asset && same(lent.behind.amount, intent.behind.amount))
  );
}
