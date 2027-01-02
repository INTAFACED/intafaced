/**
 * A field for dollars in Spanish, over a form that keeps its amount with a point. What was typed stays as it was typed, and the form hears an amount only
 * when it can mean nothing else. In English the app's own fields read it (`base/command/numbers.ts`).
 */
import { useState } from 'react';
import { unsureIn } from '../base/command/field-number.ts';
import { readDollars, typedAs, type Read } from './amount.ts';
import { useSpeech } from './speech.ts';

export function useSpokenField(text: string, set: (amount: string) => void): { value: string; read: Read; hear(typed: string): void } {
  const { lang } = useSpeech(),
    [raw, keep] = useState(''),
    means = (typed: string): string => {
      const read = readDollars(typed, lang);
      return read.is === 'one' ? read.amount : '';
    },
    // The form was filled in by something else since: that stands there then.
    value = means(raw) === text ? raw : text && !unsureIn(text) ? typedAs(text, lang) : '';
  return {
    value,
    read: readDollars(value, lang),
    hear(typed) {
      keep(typed);
      set(means(typed));
    },
  };
}
