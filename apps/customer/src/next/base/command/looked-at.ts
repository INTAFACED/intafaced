/** The same questions about an account that somebody only looks at: a public one, borrowed or pasted. It says whose answer it is, and offers no order. */
import type { Live, MarketId, Plug, Position } from '../../plug.ts';
import { behindEach } from '../aside.ts';
import { lookedWalk } from '../bare-trades.ts';
import { borrowedNow } from '../borrowed.ts';
import { coverOf } from '../cover.ts';
import { cmp } from '../dec.ts';
import { accountAmount } from '../total.ts';
import { FALLS, stopsPicture } from './account-picture.ts';
import { besideOf } from './beside.ts';
import type { Shelf } from './markets.ts';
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

/** What speaks against "safe" there, in German: the largest trade first. Null: nothing does. */
function missing(open: readonly Position[]): string | null {
  const by = (is: 'none' | 'fired' | 'late' | 'part' | 'unsure') => open.filter((p) => coverOf(p).is === is);
  const bare = [...by('none'), ...by('fired')];
  if (bare.length) {
    const names = bare.map((p) => coin(p.market));
    const who = names.length > NAMED ? `${names.length} Trades` : listed(names, 'und');
    const noun = bare.every((p) => p.side === 'short')
      ? 'Auto-Ausstieg'
      : bare.every((p) => p.side === 'long')
        ? 'Auto-Verkauf'
        : 'Auto-Verkauf oder Auto-Ausstieg';
    return `${who} ${bare.length > 1 ? 'haben' : 'hat'} keinen ${noun}.`;
  }
  const guard = ({ side }: Position): string => (side === 'short' ? 'Auto-Ausstieg' : 'Auto-Verkauf');
  const [late] = by('late');
  if (late) return `Der ${guard(late)} für ${coin(late.market)} kommt erst nach der Zwangsschließung.`;
  const [part] = by('part');
  if (part) return `Der ${guard(part)} für ${coin(part.market)} deckt nur einen Teil.`;
  const [unsure] = by('unsure');
  if (unsure) return `Auf den ${guard(unsure)} für ${coin(unsure.market)} ist kein Verlass.`;
  return null;
}

/** A person sees another account while their own answers. "You lost $0.19" would be taken for that one, so the answer has to say whose it is. */
export const besideTheirs = (p: Plug): boolean => p.mode !== 'watching' && current(p.who)?.as === 'person' && borrowedNow(p) !== null;

/** Null: nobody looks at another account, or the question isn't about what stands open there. */
export function lookedAtAnswer(p: Plug, names: Shelf, q: Question, now: number): Row | null {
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
    // The verdict comes with what a bad day would cost, and that is read only while somebody listens.
    from: desk.walkAway ?? desk.positions,
  });
  const read = desk.positions.read();
  if (read.is === 'loading') return said(de ? 'Dieses Konto wird gerade gelesen …' : 'Reading this account…');
  if (!('value' in read)) return said(de ? 'Dieses Konto kann gerade nicht gelesen werden.' : 'This account can’t be read right now.');
  // Its trades keep standing while its prices can't be read, and what it said about them then is no answer about now. One price that is missing is less.
  if (read.is === 'old' && desk.quotes?.read().is !== 'known')
    return said(de ? 'Das aktuelle Risiko dieses Kontos lässt sich nicht bestätigen.' : 'This account’s current risk can’t be confirmed.');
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
      besideOf(desk, names, open),
    ),
    // No stop can be set there, so what follows every answer is the next thing one asks, with the same picture.
    drawn = (title: string): Row => ({
      ...said(title),
      ...(picture && { picture, acts: [{ id: 'fall', title: FALLS.says(de), do: { to: 'line', text: FALLS.text } }] }),
    });
  if (q.intent === 'liquidation') return drawn(whose + sentence(answerQuestion(q, { now, positions: open })));
  const hasShort = open.some((p) => p.side === 'short');
  // Only a yes-or-no question about being safe gets a "no". "Am I in trouble?" would hear the opposite of the truth, so it gets the fact alone.
  if (!de) {
    // The window and the desk say the same: it is the verdict of that desk itself.
    const walk = current(desk.walkAway)?.walk ?? lookedWalk(open, {}, true)!;
    if (walk.is === 'not yet' && q.direct) return drawn(`${whose}no. ${walk.line}`);
    return drawn(whose + walk.line.replace(/^(?:The|Its|Every) /, (word) => word.toLowerCase()));
  }
  const against = missing(open);
  if (against) return drawn(whose + (q.direct ? `nein. ${against}` : against));
  if (open.some((p) => coverOf(p).is === 'unread'))
    return drawn(`Dieses Konto: Die ${hasShort ? 'Auto-Ausstiege' : 'Auto-Verkäufe'} konnten nicht gelesen werden.`);
  // A stop limits a loss and prevents none, so this is no "yes".
  return drawn(`Dieses Konto: Jeder Trade hat einen ${hasShort ? 'Auto-Ausstieg' : 'Auto-Verkauf'} für alles.`);
}
