/** What Pay, Card, Get paid and Your AI share, so that the four are one family: a figure, a mark with a letter, a choice, and an answer that is read again and again. */
import { noBetter, noLess } from '../../base/cents.ts';
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { cmp, mul, places, sub } from '../../base/dec.ts';
import { money as plainly } from '../../base/format.ts';
import { ENGLISH, useSpeech, type Speech } from '../../speech/speech.ts';
import { cash } from '../columns/figure.ts';
import type { Dec } from '../../plug.ts';
import './family.css';

export { fromMinor } from '../../base/bank-amount.ts';
export const toMinor = (dollars: Dec): string => {
  const [whole = '0', cents = ''] = dollars.split('.');
  if (cents.length > 2) throw new Error('A purchase is in whole cents.');
  return BigInt(whole + cents.padEnd(2, '0')).toString();
};
/** What somebody can still use, to the cent below: a cent too many would be one that isn't there. */
export const canUse = (of: Dec | null | undefined): string => (of ? cash(noBetter(of)) : '–');
/** What lies there now, and what stays once this is paid. What is short is told to the cent above. Null: it can't be read, and that is no zero. */
export function afterSays(
  has: Dec | null | undefined,
  takes: Dec,
  { say, money }: Speech = ENGLISH,
): { readonly words: string; readonly short: boolean } {
  if (has === undefined) return { words: say('Loading balance'), short: false };
  if (has === null) return { words: say('Balance unavailable'), short: false };
  const short = cmp(has, takes) < 0,
    now = money(canUse(has));
  return {
    words: short
      ? say('{now}, {missing} short', { now, missing: money(cash(noLess(sub(takes, has)))) })
      : say('{now} now, {after} after', { now, after: money(canUse(sub(has, takes))) }),
    short,
  };
}
/** 20 stands as $20, and $20.50 stays. */
export const brief = (of: Dec): string => cash(of).replace(/\.00$/, '');

/** A share of one as a percentage, with every digit it has: a fee is never rounded. */
export const percentOf = (share: Dec): string => {
  const a = mul(share, '100', 'half-up');
  return `${plainly(a, { places: places(a) })}%`;
};
/** The one figure of a pane. Its cents stand back. */
export function Sum({ children }: { children: string }): JSX.Element {
  // "Rp 45.000" is forty-five thousand in Indonesian: the dot there stands before no cents.
  const mark = useSpeech().lang === 'en' ? '.' : ',',
    [whole, cents] = children.split(mark);
  return (
    <strong className="rk-sum">
      {whole}
      {cents ? <i>{`${mark}${cents}`}</i> : null}
    </strong>
  );
}
/** A long number by its last six, as somebody reads it out. Pressed, it is there whole. */
export function ReceiptNo({ of, name: called }: { of: string; name?: string }): JSX.Element {
  const { say } = useSpeech(),
    name = called ?? say('Receipt'),
    [whole, show] = useState(of.length < 16);
  return whole ? (
    <bdi className="rk-number">
      {name} {of}
    </bdi>
  ) : (
    <button type="button" className="rk-number" aria-label={`${name} ${of}`} onClick={() => show(true)}>
      {name} …{of.slice(-6)}
    </button>
  );
}
export const Letter = ({ of, dim }: { of: string; dim?: boolean }): JSX.Element => (
  <i className={`rk-dot${dim ? ' dim' : ''}`} aria-hidden>
    {(/[\p{L}\d]/u.exec(of)?.[0] ?? '·').toUpperCase()}
  </i>
);
/** One of a few that fit on a line, each a press of its own. */
export function Chips<T extends string>({
  of,
  on,
  set,
  label,
}: {
  of: readonly (readonly [T, ReactNode])[];
  on: T | null;
  set(next: T): void;
  label: string;
}): JSX.Element {
  return (
    <div className="chips rk-chips" role="group" aria-label={label}>
      {of.map(([key, words]) => (
        <button key={key} type="button" aria-pressed={key === on} onClick={() => set(key)}>
          {words}
        </button>
      ))}
    </div>
  );
}

export interface Asked<T> {
  /** The last answer. Undefined: none has come yet. */
  readonly is: T | undefined;
  /** Since when nothing has answered any more. Null: the last question was answered. */
  readonly lost: number | null;
  again(): Promise<void>;
}
/** After a question nobody answered, so a till says "can't read" no longer than that once its connection is back. */
const SOON_MS = 3_000;
/** Asks now, again every so often while the page is seen, and at once when `again` is called. An answer that doesn't come leaves the last one standing, and `lost` says since when. */
export function useAsked<T>(ask: () => Promise<T>, everyMs: number | null): Asked<T> {
  // Each answer keeps its question, so that the card before this one never answers for it.
  const [got, set] = useState<{ to: unknown; is: T } | null>(null),
    [lost, lose] = useState<{ to: unknown; at: number } | null>(null),
    turn = useRef(0),
    failed = useRef(false),
    again = useCallback(async (): Promise<void> => {
      const mine = ++turn.current;
      try {
        const next = await ask();
        if (turn.current !== mine) return;
        failed.current = false;
        set({ to: ask, is: next });
        lose(null);
      } catch {
        if (turn.current !== mine) return;
        failed.current = true;
        lose((was) => (was?.to === ask ? was : { to: ask, at: Date.now() }));
      }
    }, [ask]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined,
      gone = false;
    const next = async (): Promise<void> => {
      if (!document.hidden) await again();
      if (!gone && everyMs !== null) timer = setTimeout(() => void next(), failed.current ? Math.min(everyMs, SOON_MS) : everyMs);
    };
    const seen = (): void => {
      if (!document.hidden) void again();
    };
    void next();
    document.addEventListener('visibilitychange', seen);
    // Back in reach: what couldn't be read is read at once, and not at the next turn.
    window.addEventListener('online', seen);
    return () => {
      gone = true;
      turn.current += 1;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('online', seen);
    };
  }, [again, everyMs]);
  return { is: got?.to === ask ? got.is : undefined, lost: lost?.to === ask ? lost.at : null, again };
}
/** Dollars that a shop gave back are usually there within a minute. From here on both sides say that it takes longer. */
export const isLateBack = (sinceMs: string): boolean => Date.now() - Number(sinceMs) > 120_000;
/** One press at a time, and what it says when it didn't go. */
export function useOne(): {
  busy: string | null;
  bad: string | null;
  hush(): void;
  run(name: string, work: () => Promise<unknown>, else_?: string): Promise<boolean>;
} {
  const [busy, wait] = useState<string | null>(null),
    [bad, fail] = useState<string | null>(null),
    { say } = useSpeech(),
    on = useRef(false);
  return {
    busy,
    bad,
    hush: () => fail(null),
    async run(name, work, otherwise = say('No confirmation yet. Check again in a moment.')) {
      if (on.current) return false;
      on.current = true;
      wait(name);
      fail(null);
      try {
        await work();
        return true;
      } catch (error) {
        fail(error instanceof Error && error.message ? error.message : otherwise);
        return false;
      } finally {
        on.current = false;
        wait(null);
      }
    },
  };
}
