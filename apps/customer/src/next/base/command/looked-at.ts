/** The same questions about an account that somebody only looks at: a public one, borrowed or pasted. It says whose answer it is, and offers no order. */
import type { Live, MarketId, Plug, Position } from '../../plug.ts';
import { behindEach } from '../aside.ts';
import { borrowedNow } from '../borrowed.ts';
import { coverOf } from '../cover.ts';
import { cmp } from '../dec.ts';
import { stopNoun } from '../stop-words.ts';
import { accountAmount } from '../total.ts';
import { FALLS, stopsPicture } from './account-picture.ts';
import { answerQuestion, sentence, type Question } from './questions.ts';
import type { Row } from './rows.ts';

const coin = (id: MarketId): string =>
  id
    .split(':')
    .pop()!
    .replace(/-PERP$/, '');
const listed = (names: readonly string[], and: string): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)!}`;
/** What it says, also while a newer one is on its way. A drawing never costs somebody the sentence, so what isn't there is just not drawn. */
const current = <T>(source?: Live<T>): T | null => {
  const is = source?.read();
  return is && 'value' in is ? is.value : null;
};
/** More names than this are counted: the line has to be read at a glance. */
const NAMED = 3;

/** What speaks against "safe" there, the largest trade first. Null: nothing does. */
function missing(open: readonly Position[], de: boolean): string | null {
  const by = (is: 'none' | 'fired' | 'late' | 'part') => open.filter((p) => coverOf(p).is === is);
  const bare = [...by('none'), ...by('fired')];
  if (bare.length) {
    const names = bare.map((p) => coin(p.market));
    const who = names.length > NAMED ? (de ? `${names.length} Trades` : `${names.length} trades`) : listed(names, de ? 'und' : 'and');
    const allShort = bare.every((p) => p.side === 'short');
    const allLong = bare.every((p) => p.side === 'long');
    if (de) {
      const noun = allShort ? 'Auto-Ausstieg' : allLong ? 'Auto-Verkauf' : 'Auto-Verkauf oder Auto-Ausstieg';
      return `${who} ${bare.length > 1 ? 'haben' : 'hat'} keinen ${noun}.`;
    }
    const noun = allShort ? 'auto-close' : allLong ? 'auto-sell' : 'auto-sell or auto-close';
    return `${who} ${bare.length > 1 ? 'have' : 'has'} no ${noun}.`;
  }
  const [late] = by('late');
  if (late) {
    const name = coin(late.market);
    return de
      ? `Der ${late.side === 'short' ? 'Auto-Ausstieg' : 'Auto-Verkauf'} für ${name} kommt erst nach der Zwangsschließung.`
      : `The ${stopNoun(late.side)} on ${name} comes after the forced close.`;
  }
  const [part] = by('part');
  if (part) {
    const name = coin(part.market);
    return de
      ? `Der ${part.side === 'short' ? 'Auto-Ausstieg' : 'Auto-Verkauf'} für ${name} deckt nur einen Teil.`
      : `The ${stopNoun(part.side)} on ${name} covers only a part of it.`;
  }
  return null;
}

/** A person sees another account while their own answers. "You lost $0.19" would be taken for that one, so the answer has to say whose it is. */
export const besideTheirs = (p: Plug): boolean => p.mode !== 'watching' && current(p.who)?.as === 'person' && borrowedNow(p) !== null;

/** Null: nobody looks at another account, or the question isn't about what stands open there. */
export function lookedAtAnswer(p: Plug, q: Question, now: number): Row | null {
  const desk = borrowedNow(p);
  if (!desk || !['safety', 'sleep', 'trouble', 'stops', 'liquidation'].includes(q.intent)) return null;
  const { de } = q;
  const said = (title: string): Row => ({
    id: 'question',
    title,
    note: '',
    means: `question|looked|${q.intent}`,
    word: null,
    thing: { is: 'step' },
    off: null,
    acts: [],
    from: desk.positions,
  });
  const read = desk.positions.read();
  if (read.is === 'loading') return said(de ? 'Dieses Konto wird gerade gelesen …' : 'Reading this account…');
  if (!('value' in read)) return said(de ? 'Dieses Konto kann gerade nicht gelesen werden.' : 'This account can’t be read right now.');
  const open = [...read.value].sort((a, b) => cmp(b.value, a.value));
  if (!open.length) return said(de ? 'Dieses Konto hat keine offenen Trades.' : 'This account has no open trades.');
  const whose = de ? 'Dieses Konto: ' : 'This account: ';
  const worth = current(desk.account),
    // Nobody can set a stop there, so no trade leads anywhere.
    picture = stopsPicture(
      { now, positions: open, equity: worth?.inTrading ?? accountAmount(worth, 'equity'), backingEquity: behindEach(worth, open) },
      { market: null, stake: null, leads: false },
      'said',
      true,
    ),
    // No stop can be set there, so what follows every answer is the next thing one asks, with the same picture.
    drawn = (title: string): Row => ({
      ...said(title),
      ...(picture && { picture, acts: [{ id: 'fall', title: FALLS.says(de), do: { to: 'line', text: FALLS.text } }] }),
    });
  if (q.intent === 'liquidation') return drawn(whose + sentence(answerQuestion(q, { now, positions: open })));
  const against = missing(open, de);
  // Only a yes-or-no question about being safe gets a "no". "Am I in trouble?" would hear the opposite of the truth, so it gets the fact alone.
  if (against) return drawn(whose + (q.direct ? `${de ? 'nein' : 'no'}. ${against}` : against.replace(/^The /, 'the ')));
  const allShort = open.every((p) => p.side === 'short');
  const hasShort = open.some((p) => p.side === 'short');
  const plEn = allShort ? 'auto-closes' : hasShort ? 'auto-exits' : 'auto-sells';
  const sgEn = allShort ? 'auto-close' : hasShort ? 'auto-exit' : 'auto-sell';
  const plDe = hasShort ? 'Auto-Ausstiege' : 'Auto-Verkäufe';
  const sgDe = hasShort ? 'Auto-Ausstieg' : 'Auto-Verkauf';
  if (open.some((p) => coverOf(p).is === 'unread'))
    return drawn(de ? `Dieses Konto: Die ${plDe} konnten nicht gelesen werden.` : `This account: its ${plEn} couldn’t be read.`);
  // A stop limits a loss and prevents none, so this is no "yes".
  return drawn(de ? `Dieses Konto: Jeder Trade hat einen ${sgDe} für alles.` : `This account: every trade has an ${sgEn} for all of it.`);
}
