/** "Am I safe?" from an address alone. A yes only covers the trades at the exchange until this time tomorrow, and never what lives in the app. */
import type { Danger } from '../../../customer/src/next/plug';
import type { Answer } from '../../../customer/src/next/night/answer';

export interface Safe {
  readonly is: 'yes' | 'no' | 'cant tell';
  /** "Yes", "No", "I can’t tell" */
  readonly words: string;
  readonly why: string;
  readonly todo: string | null;
}

/** These speak against a yes also where nobody can close the trade by force. */
const URGENT: readonly Danger['kind'][] = ['near liquidation', 'no stop', 'late stop', 'stop fired'];

export function safeOf(night: Answer, dangers: readonly Danger[]): Safe {
  const [first] = night.why;
  if (night.is === 'not yet' && first) return { is: 'no', words: 'No', why: first.words, todo: first.todo };
  const urgent = dangers.find(({ kind }) => URGENT.includes(kind));
  if (urgent) return { is: 'no', words: 'No', why: urgent.words, todo: 'Set a stop loss for the whole position, or make it smaller.' };
  const [doubt] = night.doubts;
  if (doubt) return { is: 'cant tell', words: 'I can’t tell', why: doubt.words, todo: doubt.todo };
  if (night.is === 'go' || night.is === 'empty') return { is: 'yes', words: 'Yes', why: night.line, todo: null };
  return { is: 'cant tell', words: 'I can’t tell', why: night.line, todo: null };
}
