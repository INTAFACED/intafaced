/** What a typed amount means, before anything is sold, given back or paid: in words, or the two that it can mean with a press for each. */
import type { JSX } from 'react';
import { cash } from '../ui/columns/figure.ts';
import { spoken, typedAs, type Read } from './amount.ts';
import { useSpeech } from './speech.ts';
import './speech.css';

export function Meant({
  of,
  pick,
  off,
  among = () => true,
  wrong,
}: {
  of: Read;
  /** Puts the one they meant in the field. */ pick(typed: string): void;
  off?: boolean;
  /** Which amounts can be meant at all: no more goes back than came. */ among?: (amount: string) => boolean;
  /** Instead of "can't be read", where something closer can be said. */ wrong?: string;
}): JSX.Element | null {
  const { say, lang, money } = useSpeech(),
    can = of.is === 'one' ? [of.amount].filter(among) : of.is === 'two' ? of.amounts.filter(among) : [];
  if (of.is === 'empty') return null;
  if (!can.length) return <p role="alert">{wrong ?? say('Use a positive amount with up to two decimal places.')}</p>;
  if (of.is === 'one') return <p className="meant-words">{spoken(can[0]!, lang)}</p>;
  return (
    <div className="meant-which" role="group" aria-label={say('Which amount do you mean?')}>
      <p role="alert">{say('Which amount do you mean?')}</p>
      {can.map((one) => (
        <button key={one} type="button" disabled={off} onClick={() => pick(typedAs(one, lang))}>
          <b>{money(cash(one))}</b> {spoken(one, lang)}
        </button>
      ))}
    </div>
  );
}
