/**
 * The shop's own dollars on their way into its wallet, from Spending or from trading, in the language of its till. The engine says all of this in English;
 * in another language it is said from what the move is, so that no amount and no state is taken out of a sentence.
 */
import type { Move, MoneyDraft, MoneyPreview, MoneyReviewed } from '../../plug/money.ts';
import type { Dec } from '../../plug.ts';
import { ENGLISH, useSpeech, type Plain, type Speech } from '../../speech/speech.ts';
import { dueWords, feeAhead, hasLeft, moveAmounts, outcomeOf, sumIn } from '../columns/outcome.ts';
import { dayOf } from './words.ts';

const PLACES: Partial<Record<string, string>> = { spending: 'Spending', trading: 'trading' },
  isOwn = (from: string, to: string, asset: string): boolean => asset === 'USDC' && to === 'wallet' && from in PLACES;
/** Only this way is the till's. Any other move that should stand there stays in English, all of it. */
export const useBroughtBy = (d: MoneyDraft): Speech => {
  const own = useSpeech();
  return d.do === 'move' && isOwn(d.from, d.to, d.asset) ? own : ENGLISH;
};
export const useBroughtIn = (m: Move | null): Speech => {
  const own = useSpeech();
  return m && isOwn(m.from.where, m.to.where, m.asset) ? own : ENGLISH;
};
const placeOf = (where: string): string => PLACES[where] ?? where;

/** What the steps are called, whichever list they come from. What is done, and when, stands beside them. */
const STEPS: readonly (readonly [RegExp, Plain])[] = [
  [/^(You confirm|Confirm it’s you)/, 'Confirm it’s you'],
  [/^Your wallet sign/, 'Your wallet signs it'],
  [/^(It arrive|Reache)/, 'It arrives in your wallet'],
  [/^(The network confirm|Waiting for the network)/, 'The network confirms it'],
  [/^Didn’t leave/, 'It didn’t go through.'],
];
export function stepSays(words: string, from: string, { lang, say }: Speech): string {
  if (lang === 'en') return words;
  if (/^(It )?(left|leaves|leaving) /i.test(words)) return say('It leaves {place}', { place: placeOf(from) });
  const known = STEPS.find(([is]) => is.test(words));
  return known ? say(known[1]) : words;
}
/** What is agreed to, over the figures of the review. */
export function reviewSays(r: MoneyReviewed, english: string, { lang, say, money }: Speech): string {
  const { amount, arrives } = r.preview;
  return lang === 'en' || r.draft.do !== 'move' || amount === null || arrives === null
    ? english
    : say('Bring {amount} over from {place}. {arrives} arrives in your wallet.', {
        amount: money(sumIn('USDC', amount)),
        place: placeOf(r.draft.from),
        arrives: money(sumIn('USDC', arrives)),
      });
}
/** A risk they have to tick. The engine names it by its id: the one thing that is asked here is whether the same goes once more. */
export const riskSays = ({ id, words }: { id: string; words: string }, { lang, say }: Speech): string =>
  lang !== 'en' && id === 'again' ? say('You brought over the same amount a short while ago. Bring it once more?') : words;
export const feeSays = (v: Pick<MoneyPreview, 'fee' | 'gas' | 'way'>, { money, heard }: Speech): string => heard(money(feeAhead(v)));
export const lasts = (seconds: number, { lang, say }: Speech): string =>
  lang === 'en'
    ? seconds < 90
      ? `${seconds} seconds`
      : `${Math.round(seconds / 60)} minutes`
    : seconds < 90
      ? say('{n} seconds', { n: seconds })
      : say('{n} minutes', { n: Math.round(seconds / 60) });

/** Why it can't be brought over, where nobody has translated it: that it didn't go is what counts. */
export const NOT_NOW: Plain = 'This can’t be brought over right now. Nothing was sent. Try again in a moment.';
/** "On Base": which network has it. */
export const proofSays = (words: string, { lang, say }: Speech): string =>
  lang === 'en'
    ? words
    : words.startsWith('On ') && words !== 'On the network'
      ? say('On {network}', { network: words.slice(3) })
      : say('On the network');

const LEAD: Record<Move['state'], Plain> = {
  arrived: 'Arrived in your wallet',
  moving: 'Should arrive in your wallet',
  asking: 'We are finding out',
  'needs you': 'Waits for you',
  'came back': 'Nothing arrived in your wallet',
  stopped: 'Nothing arrived in your wallet',
  'not credited': 'Nothing arrived in your wallet',
};
export interface MoveSaid {
  readonly lead: string;
  readonly figure: string;
  readonly under: string;
  /** How it stands now. Null: it is there, and nothing more is to be said. */
  readonly now: string | null;
  readonly facts: readonly (readonly [name: string, value: string | null, arrival?: true])[];
}
/** One move from its first second to its last. `english`: how its page cleans up what the engine says. */
export function moveSays(m: Move, speech: Speech, english: (words: string) => string): MoveSaid {
  const { lang, say, money, heard } = speech;
  if (lang === 'en') {
    const { lead, figure, under } = outcomeOf(m);
    return {
      lead,
      figure,
      under,
      now: m.state === 'arrived' ? null : m.state === 'moving' ? dueWords(m) : english(m.now.words),
      facts: moveAmounts(m),
    };
  }
  const place = placeOf(m.from.where),
    dollars = (x: Dec): string => money(sumIn(m.asset, x)),
    over = m.state === 'came back' || m.state === 'stopped' || m.state === 'not credited',
    // What is over or has no answer yet stands with all that it was about, and never as what arrived.
    figure = (m.state === 'arrived' || m.state === 'moving') && m.arrives !== null ? m.arrives : m.amount,
    // The fee as `moveAmounts` tells it: what came back cost nothing, whatever was quoted before.
    told = (value: string): string =>
      value
        .split(' and ')
        .map((one) => heard(money(one)))
        .join(' + ');
  return {
    lead: say(LEAD[m.state]),
    figure: dollars(figure),
    under: over
      ? m.now.where === m.from.where
        ? say('It is still in {place}.', { place })
        : say('It didn’t go through.')
      : `${say(hasLeft(m) ? '{amount} left {place}.' : '{amount} leaves {place}.', { amount: dollars(m.amount), place })}${
          m.arrives === null ? ` ${say('How much arrives isn’t known yet.')}` : ''
        }`,
    now: m.state === 'arrived' || over ? null : nowSays(m, speech),
    facts: moveAmounts(m).map(([name, value, arrival]): MoveSaid['facts'][number] => {
      const said = value === null ? null : name === 'Fee' ? told(value) : money(value);
      return arrival ? [heard(name), said, true] : [heard(name), said];
    }),
  };
}
function nowSays(m: Move, { say, date }: Speech): string {
  if (m.state === 'needs you') return say('Nothing sent yet.');
  if (m.state === 'asking') return say('No answer yet. Don’t bring it over a second time.');
  if (m.late) return say('It takes longer than usual. Don’t bring it over a second time.');
  if (!hasLeft(m)) return say('It is being sent.');
  if (m.unread) return say('Reading whether it has arrived…');
  if (m.inBlock) return say('It is there. For a few more minutes the network could still undo it.');
  if (m.expected === null) return say('When it arrives isn’t known');
  return m.expected <= Date.now()
    ? say('Should be there any moment')
    : say('Should arrive: {time}', { time: date(dayOf(m.expected), m.expected) });
}
