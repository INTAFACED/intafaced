import { useAppProduct } from '@intafaced/ui/product';
import { defineCopy } from '../../../../shared/i18n';

export const exitLinesCopy = defineCopy('trade.futures.exit-lines', {
  'Stop line': 'Stop {price} · {result} · {r}',
  'Target line': 'Target {price} · {result} · {r}',
  'Stop line brief': 'Stop {price}',
  'Target line brief': 'Target {price}',
  'Breakout brief': 'Breakout {price}',
  'Touch brief': 'Touch {price}',
  'Stop held brief': 'Stop {price}, waits for its order',
  'Target held brief': 'Target {price}, waits for its order',
  'Stop line no r': 'Stop {price} · {result}',
  'Target line no r': 'Target {price} · {result}',
  'New stop line': 'New stop {price} · {result}',
  'Entry line': 'Entry {price}',
  'R value': '{r}R',
  'R not known': 'R not known',
  'Not known': 'not known',
  'Not sent': 'not sent',
  Sending: 'sending',
  'Stop handle': 'Stop line for {symbol} at {price}: drag to move it',
  'Target handle': 'Target line for {symbol} at {price}: drag to move it',
  'Entry handle': 'Entry line for {symbol} at {price}',
  'Entry handle drag': 'Entry line for {symbol} at {price}: drag out a stop',
  Breakeven: 'Breakeven',
  'Breakeven on chart': 'Move the stop on {symbol} to breakeven',
  'Breakeven on row': 'Breakeven {symbol}',
  'Stop to entry': 'Stop to entry',
  'Stop to entry on chart': 'Stop to entry {symbol}',
  'Stop moved': 'The venue holds your stop at {price}.',
  'Target moved': 'The venue holds your target at {price}.',
  'Stop placed': 'Your stop rests on the venue at {price}, reduce-only for the whole position.',
  'Stop not on venue': 'The venue does not hold that stop, so nothing was sent.',
  'Not moved': '{detail}',
  'Venue refused move': 'The venue refused the move: {detail} Your order stays where the venue holds it.',
  'Both rest':
    'Both rest now: the new {kind} at {price} and the old one at {from}, which could not be cancelled. Move either one to clear the other, or cancel one under Exit orders. The reason: {detail}',
  'Move unknown':
    'The venue has not said whether your {kind} moved to {price}. It is shown where the venue last held it until the move is read there. No other move of it is sent until this one is answered.',
  'Stop unknown':
    'The venue has not said whether your new stop at {price} rests. It shows here once it is read there. No second stop is sent until this one is answered.',
  'Stop earlier': 'Your earlier stop at {price} rests on the venue after all, so nothing new was sent. Drag that line to move it.',
  'Line fires above':
    'The mark price is {mark} now, so a {kind} at {price} would fire at once. It has to be above the mark. Nothing was sent.',
  'Line fires below':
    'The mark price is {mark} now, so a {kind} at {price} would fire at once. It has to be below the mark. Nothing was sent.',
  'Line not read': 'Your orders and positions could not be read, so nothing was sent. Try again in a moment.',
  'Line position gone': 'Your position on {symbol} is closed, so nothing was sent.',
  'Line order gone': 'That order no longer waits on the venue, so nothing was sent.',
  'Line stop exists': 'A stop already rests on {symbol} at {price}, so nothing was sent. Drag that line to move it.',
  'Exit review stop': 'Review the move of your stop on {symbol}',
  'Exit review target': 'Review the move of your target on {symbol}',
  'Exit review entry': 'Review a new stop on {symbol}',
  'Exit review from': 'Trigger price now',
  'Exit review to': 'New trigger price',
  'Exit review limit': 'New limit price',
  'Exit review size': 'Size',
  'Exit review side': 'Order',
  'Exit review side market': '{side} at the market, reduce-only',
  'Exit review side limit': '{side} as a limit order, reduce-only',
  'Exit review judged': 'Judged on',
  'Exit review mark': 'Mark price',
  'Exit review result': 'Result if it fills there, after fees',
  'Confirm move': 'Confirm move',
  'Confirm stop': 'Confirm stop',
  'Breakeven done':
    'Your stop rests at breakeven, {price}: the entry {entry} with the venue’s fee and ours, in and out ({bps} bps on the way out).',
  'Breakeven refused': '{detail}',
  'Stop to entry done':
    'Your stop rests at your entry, fees included, {price}: the entry {entry} with the venue’s fee and ours, in and out ({bps} bps on the way out).',
  'Stop to entry refused': 'The stop can’t go to entry. {detail}',
  'Stop to entry review title': 'Review: stop to entry on {symbol}',
  'Breakeven review title': 'Review moving your stop on {symbol} to breakeven',
  'Breakeven review position': 'Position',
  'Breakeven review position value': '{side} {size} {base}',
  'Breakeven review entry': 'Entry price',
  'Breakeven review stop now': 'Stop now',
  'Breakeven review no stop': 'None rests now',
  'Breakeven review new stop': 'New stop',
  'Breakeven review fees': 'Fees counted',
  'Breakeven review fees value': '{opening} {quote} paid to open, {bps} bps to close',
  'Breakeven review order': 'Order',
  'Breakeven review order value': '{side} at the market, reduce-only, for the whole position',
  'Breakeven review replaces': 'Then the stop now resting is cancelled, so one stop is left.',
  'Breakeven confirm': 'Confirm breakeven',
  'Stop to entry confirm': 'Confirm stop to entry',
  'Breakeven changed':
    'The breakeven worked out now differs from the one you reviewed, so nothing was sent. Press Breakeven again to review it afresh.',
  'Stop to entry changed':
    'The price that covers your entry and its fees now differs from the one you reviewed, so nothing was sent. Ask again to review it afresh.',
  'Stop to entry unknown':
    'The venue has not said whether your stop moved to entry at {price}. This says so once it is read there. Pressing again asks for that same stop, so it cannot rest twice.',
  'Stop to entry old unknown':
    'Your stop at entry, {price}, rests. The venue has not said whether the old one was cancelled: your open orders show it for as long as it rests.',
  'Stop to entry both rest':
    'Both rest now: the new stop at entry and the old one, which could not be cancelled. Ask again to clear it, or cancel it under Exit orders. The reason: {detail}',
  'Breakeven unknown':
    'The venue has not said whether your stop moved to breakeven at {price}. This says so once it is read there. Pressing again asks for that same stop, so it cannot rest twice.',
  'Breakeven old unknown':
    'Your stop at breakeven, {price}, rests. The venue has not said whether the old one was cancelled: your open orders show it for as long as it rests.',
  'Breakeven both rest':
    'Both rest now: the new stop at breakeven and the old one, which could not be cancelled. Press Breakeven again to clear it, or cancel it under Exit orders. The reason: {detail}',
  'No answer': 'No answer came back, so this may not have happened. Read your open orders: what the venue holds is what counts.',
  'Edit trigger title': 'Move your {kind} on {symbol}',
  'Edit trigger intro':
    'Your {kind} rests on the venue as its trigger order, armed at {price} on the {source}. Moving it changes only the trigger: it stays a reduce-only trigger order, and you review the move before it is sent.',
  'Trigger market unread': '{symbol} is not among the markets read from the venue now, so nothing was sent. Try again in a moment.',
  'Trigger price': 'Trigger price',
  'Move trigger': 'Move trigger',
  Close: 'Close',
  kind_stop_loss: 'stop loss',
  kind_take_profit: 'take profit',
  judged_mark: 'mark price',
  judged_last: 'last traded price',
  'Breakeven not finished': {
    one: 'The venue had not finished moving your stop after {count} try. Read your open orders: the stop it holds is the one that counts.',
    other:
      'The venue had not finished moving your stop after {count} tries. Read your open orders: the stop it holds is the one that counts.',
  },
});

/** What the move is called here: the desk's rows, chart, notes and review say one name, and the phone says its own. */
export const useEntryStopName = () => (useAppProduct() === 'desktop' ? 'Stop to entry' : 'Breakeven');
