/** The one row for "set up my morning: …". What it says is read on the page it opens (`morning.ts`), which comes with that page and not with every screen. */
import type { Row, Seen } from './rows.ts';

const ASKS =
    /^(?:(?:please|pls|can you|let['’]?s|help me)\s+)*(?:(?:set ?up|prepare|plan|start|get ready for)\s+(?:(?:my|the|a|this)\s+)?(?:trading\s+)?(?:morning|day|session)|my\s+(?:trading\s+)?morning|(?:the\s+)?morning\s+(?:set-?up|routine|plan|page)|good morning|(?:the\s+)?same\s+(?:morning|set-?up)\s+as\s+(?:yesterday|last time|before))(?![\w'’])[\s:,.!–-]*([\s\S]*)$/i,
  LAST = /^(?:the )?same (?:(?:morning|set-?up|thing) )?as (?:yesterday|last time|before)$|^same again$/i;

/** It brings back the last one. */
export const asksLast = (said: string): boolean => LAST.test(said.trim());

/** What was typed after "set up my morning". Null: it is about something else. */
export function morningAsked(text: string): string | null {
  const t = text.trim(),
    a = ASKS.exec(t);
  return a ? (asksLast(t) ? t : a[1]!.trim()) : null;
}

/** It opens the page, and nothing is set by it. */
export function morningRow(s: Seen, text: string): Row | null {
  const said = morningAsked(text),
    { morning } = s.host;
  if (said === null || !morning || s.plug.mode === 'watching' || s.plug.replayAt !== undefined) return null;
  return {
    id: 'morning',
    title: 'Set up your morning',
    note: said ? 'All of it on one page. Nothing is set yet' : 'Coins, risk, alerts and a pause, on one page',
    word: null,
    thing: { is: 'step' },
    off: null,
    means: `morning|${said}`,
    typed: true,
    acts: [{ id: 'open', title: 'See the page', do: { to: 'go', run: () => morning(said, s) } }],
  };
}
