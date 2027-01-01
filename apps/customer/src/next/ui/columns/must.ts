/** What has to be looked at before money leaves to somebody, and what the person really did about it. Only that goes to the engine, never what was merely shown. */
import { useState } from 'react';
import type { MoneyDraft, MoneyGiven, MoneyReviewed } from '../../plug/money.ts';

type Risk = Extract<MoneyReviewed['must'][number], { must: 'accept' }>;
export interface Looked {
  /** The sentence that asks for the last four characters of the address. Null: nobody asks for them. */
  readonly asks: string | null;
  readonly four: string;
  type(text: string): void;
  readonly risks: readonly Risk[];
  agreed(x: Risk): boolean;
  agree(x: Risk, on: boolean): void;
  /** Everything that was asked for is done. */
  readonly all: boolean;
  /** What is still to be done before the button works, for under it. Null: nothing. */
  readonly missing: string | null;
  readonly given: MoneyGiven;
}
/** A risk is agreed to as it reads: when its words change in a newer review it is asked again, and another draft starts with nothing done. */
export function useMust(draft: MoneyDraft, r: Pick<MoneyReviewed, 'must'> | null | undefined): Looked {
  const key = JSON.stringify(draft),
    empty = { key, four: '', yes: [] as readonly string[] },
    [kept, keep] = useState(empty),
    mine = kept.key === key ? kept : empty,
    said = (x: Risk): string => `${x.id}: ${x.words}`;
  const must = r?.must ?? [],
    asks = must.find((x) => x.must === 'last four')?.words ?? null,
    risks = must.flatMap((x) => (x.must === 'accept' ? [x] : [])),
    four = mine.four.trim(),
    agreed = (x: Risk): boolean => mine.yes.includes(said(x)),
    put = (x: Partial<typeof empty>): void => keep((o) => ({ ...(o.key === key ? o : empty), ...x }));
  const to = draft.do === 'send' && /^0x[0-9a-f]{40}$/i.test(draft.to) ? draft.to : null,
    // The engine refuses them too. Here it is said before anybody holds a button for nothing.
    wrong = four.length === 4 && to !== null && !to.toLowerCase().endsWith(four.toLowerCase());
  const [typed, open] = [!asks || (four.length === 4 && !wrong), risks.filter((x) => !agreed(x)).length];
  return {
    asks,
    four: mine.four,
    type: (t) => put({ four: t }),
    risks,
    agreed,
    agree: (x, on) => put({ yes: on ? [...mine.yes, said(x)] : mine.yes.filter((y) => y !== said(x)) }),
    all: typed && open === 0,
    missing: !typed
      ? wrong
        ? 'Those aren’t the last four characters of the address.'
        : 'It waits for the last four characters.'
      : open
        ? `It waits for ${open > 1 ? `${open} ticks` : 'the tick'} above.`
        : null,
    given: { ...(asks ? { lastFour: four } : {}), accept: risks.filter(agreed).map((x) => x.id) },
  };
}
