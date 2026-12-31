/** Stands where Home and the phone have no answer: what is nearest takes that place before anything is painted. It shows nothing itself. */
import { useLayoutEffect } from 'react';
import type { Command } from './command.ts';

export function Nearest({ c, text }: { c: Command; text: string }): null {
  useLayoutEffect(() => c.near(text), [c, text]);
  return null;
}
