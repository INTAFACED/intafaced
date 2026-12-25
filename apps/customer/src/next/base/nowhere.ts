/** Addresses that lead to no page of this app. What the app doesn't hold is offered nowhere; only an older link or a wrong one ends here, and says so. */
import type { Place } from './command/rows.ts';

export interface Nowhere {
  readonly title: string;
  readonly words: string;
}
const NOWHERE = {
  /** Of the app before this one, or in an older mail or notice. */
  gone: { title: 'Nothing is here', words: 'The page behind this link isn’t part of the app.' },
  fees: { title: 'Fees', words: 'Every review says its fee before you send.' },
  nothing: { title: 'Nothing is here', words: 'There is no page at this address.' },
} as const satisfies Readonly<Record<string, Nowhere>>;
export type NowhereId = keyof typeof NOWHERE;
export const NOTHING: Nowhere = NOWHERE.nothing;

/** Answers in the search line whoever types it. */
export const feesPlace = (tell: (it: Nowhere) => void): Place => ({
  id: 'fees',
  title: NOWHERE.fees.title,
  also: 'fee tier maker taker commission',
  kind: 'help',
  go: () => tell(NOWHERE.fees),
});
/** What a part of Home names, or null: it is Home itself. */
export const nowhereOf = (part: string | undefined): Nowhere | null =>
  part && Object.hasOwn(NOWHERE, part) ? NOWHERE[part as NowhereId] : null;
