/** What somebody is called: a name for their address, seen by nobody else. Money goes where the address says, so a review shows that in full. */
import { useState, type JSX } from 'react';
import type { Somebody } from '../../plug/money.ts';
import { useKnown, usePlug } from './kit.tsx';

const low = (address: string): string => address.trim().toLowerCase();
/** An address is the same one in large and in small letters. */
export const personAt = (people: readonly Somebody[] | null, address: string): Somebody | undefined =>
  people?.find((one) => low(one.address) === low(address));
/** What they are called now. `was`: the name a page was opened with, for as long as the list is still being read. */
export const nameAt = (people: readonly Somebody[] | null, address: string, was: string | null = null): string | null =>
  people === null ? was : (personAt(people, address)?.name ?? null);
/** How often money went to them. Somebody can have a name before they were sent anything. */
export const sentTo = ({ times }: Pick<Somebody, 'times'>): string =>
  times === 0 ? 'nothing sent yet' : times === 1 ? 'sent once' : `sent ${times} times`;

export function Called({
  address,
  className,
  wrong,
}: {
  address: string;
  className: string;
  wrong: (words: string) => JSX.Element;
}): JSX.Element | null {
  const money = usePlug().money,
    now = nameAt(useKnown(money?.people), address) ?? '',
    /** What is being typed. Null: the field shows what is kept. */ [text, type] = useState<string | null>(null),
    [said, say] = useState<string | null>(null);
  if (!money?.name || !/^0x[0-9a-f]{40}$/.test(low(address))) return null;
  const keep = (): void => {
    if (text === null) return;
    if (text.trim() === now) {
      type(null);
      say(null);
      return;
    }
    void money.name!(address, text).then((answer) => {
      const no = 'refused' in answer;
      say(no ? answer.words : null);
      if (!no) type((one) => (one === text ? null : one));
    });
  };
  return (
    <>
      <label className={className}>
        <span>Name</span>
        <input
          value={text ?? now}
          placeholder="Only you see it"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          enterKeyHint="done"
          onChange={(e) => type(e.target.value)}
          onBlur={keep}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.repeat) e.currentTarget.blur();
          }}
        />
      </label>
      {said ? wrong(said) : null}
    </>
  );
}
