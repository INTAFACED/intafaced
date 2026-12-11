import { defineCopy } from '../../../shared/i18n';

// The Coach asked from Journal (J-portfolio-19 #7). English source; curly apostrophes on purpose.
export const journalCoachCopy = defineCopy('trade.journalCoach', {
  title: 'Coach',
  intro:
    'Ask about your own trading. The Coach reads this journal’s closed trades, names what it finds with the trades it read, and never tells you what to buy or sell.',
  question: 'Ask the Coach about your journal',
  ask: 'Ask',
  asking: 'Reading your journal and asking the Coach…',
  answerTitle: 'Coach answer',
  patternTitle: 'What your journal shows',
  pattern: {
    one: '{count} trade opened after a losing close, together {net} and {r}R over {rCount} with a stop set before entry. Read from {read} closed trades.',
    other:
      '{count} trades opened after a losing close, together {net} and {r}R over {rCount} with a stop set before entry. Read from {read} closed trades.',
  },
  patternNone: 'None of the {read} closed trades read was opened after a losing close.',
  tradesTitle: 'The trades it read',
  tradeLine: '{market} opened {minutes} min after a losing close of {loss}: it made {net}',
  tradeR: ' ({r}R)',
  suggest:
    'Before your next trade after a loss, take a pause, or set your own cool-down after a loss so the desk warns you inside it. The Coach makes no buy or sell call.',
  words: 'The Coach’s words',
  answerReplayed: 'This is the stored answer to the same question. Nothing was asked again and nothing was billed again.',
  billed: 'Billed for this answer',
  unpaid: 'The charge for this answer is held: the ledger refused it, and asking the same question again settles it.',
  unknownNet: 'not reported',
  refusedTitle: 'The Coach refused this question',
  advice: 'The Coach does not make buy or sell calls.',
  journalUnavailable: 'Your journal couldn’t be read just now, so nothing was asked or billed.',
  journalNotOwn: 'The Coach reads only a venue account your own wallet has signed for here.',
  journalForbidden: 'Your account may not read the trading journal here, so the Coach can’t read it either. Nothing was asked or billed.',
  engineUnavailable: 'The Coach engine is unavailable on this deployment.',
  priceUnset: 'The Coach has no published price, so it refuses every question.',
  spendLimit: 'This answer would pass the Coach spending limit.',
  fundsInsufficient: 'Your balance does not cover this answer.',
  replay: 'This question was already asked and its answer could not be stored, so it is not asked or billed again.',
  runInProgress: 'This question is still being answered. Check again in a moment.',
  scopeUnset: 'Your session may not run the Coach.',
  personOnly: 'Only you, signed in yourself, may ask the Coach.',
  unknownRefusal: 'The Coach refused this question.',
  uncertainTitle: 'The answer did not arrive',
  uncertainBody: 'The question may have been answered. Check again: the same question is looked up, never asked twice.',
  checkAgain: 'Check again',
  errorTitle: 'The Coach could not be reached',
});
