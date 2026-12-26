/** The same questions about an account that somebody only looks at: a public one, borrowed or pasted. It says whose answer it is, and offers no order. */
import type { Live, MarketId, Plug, Position } from '../../plug.ts';
import { borrowedNow } from '../borrowed.ts';
import { coverOf } from '../cover.ts';
import { cmp } from '../dec.ts';
import { accountAmount } from '../total.ts';
import { stopsPicture } from './account-picture.ts';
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
  const by = (is: 'none' | 'fired' | 'late' | 'part') => open.filter((p) => coverOf(p).is === is).map((p) => coin(p.market));
  const bare = [...by('none'), ...by('fired')];
  if (bare.length) {
    const who = bare.length > NAMED ? (de ? `${bare.length} Trades` : `${bare.length} trades`) : listed(bare, de ? 'und' : 'and');
    return de ? `${who} ${bare.length > 1 ? 'haben' : 'hat'} keinen Stopp.` : `${who} ${bare.length > 1 ? 'have' : 'has'} no stop.`;
  }
  const [late] = by('late');
  if (late) return de ? `Der Stopp für ${late} kommt erst nach der Zwangsschließung.` : `The stop on ${late} comes after the forced close.`;
  const [part] = by('part');
  if (part) return de ? `Der Stopp für ${part} deckt nur einen Teil.` : `The stop on ${part} covers only a part of it.`;
  return null;
}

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
      { now, positions: open, equity: worth?.inTrading ?? accountAmount(worth, 'equity') },
      { market: null, stake: null, leads: false },
      'said',
    ),
    drawn = (title: string): Row => ({ ...said(title), ...(picture && { picture }) });
  if (q.intent === 'liquidation') return drawn(whose + sentence(answerQuestion(q, { now, positions: open })));
  const against = missing(open, de);
  // Only a yes-or-no question about being safe gets a "no". "Am I in trouble?" would hear the opposite of the truth, so it gets the fact alone.
  if (against) return drawn(whose + (q.direct ? `${de ? 'nein' : 'no'}. ${against}` : against.replace(/^The /, 'the ')));
  if (open.some((p) => coverOf(p).is === 'unread'))
    return drawn(de ? 'Dieses Konto: Die Stopps konnten nicht gelesen werden.' : 'This account: its stops couldn’t be read.');
  // A stop limits a loss and prevents none, so this is no "yes".
  return drawn(de ? 'Dieses Konto: Jeder Trade hat einen Stopp für alles.' : 'This account: every trade has a stop for all of it.');
}
