import assert from 'node:assert/strict';
import { test } from 'vitest';
import { lateAnswer } from './hl-late-answer.mjs';

const answered = (words) => lateAnswer('Exchange answered', `Exchange answered\n\n${words}\n\nDone`);

test('an order the exchange shows late counts only when all of it is there', () => {
  assert.equal(lateAnswer('Unconfirmed', 'Sent at 00:52, no answer yet.'), null);
  assert.equal(lateAnswer('Receipt', 'Sold 0.017 ETH.'), 'accepted');
  assert.equal(lateAnswer('Didn’t go through', 'What was sent in ETH never reached the exchange, and it can’t any more.'), 'refused');
  for (const whole of [
    'Your order did reach the exchange: sold 0.017 of 0.017 ETH at 1,660.5.',
    'Your order did reach the exchange and rests there: 0.01 ETH at 1,500.',
    'Your order to buy 0.01 ETH once the price rises to 1,900 did reach the exchange and waits there.',
    'The stop loss in ETH at 1,692 did reach the exchange and stands there.',
    'What was sent in ETH did reach the exchange.',
  ])
    assert.equal(answered(whole), 'accepted', whole);
  for (const less of [
    '',
    'Your order did reach the exchange: sold 0.01 of 0.017 ETH at 1,660.5.',
    'Your order did reach the exchange: sold 0.017 of 0.017 ETH at 1,660.5. The stop loss at 1,692 isn’t there.',
    "Order 1 of 2 (buy 0.0085 ETH, take profit 1,691.4) did reach the exchange. Order 2 of 2 (buy 0.0085 ETH, take profit 1,845.2) wasn't sent.",
    'Your order did reach the exchange and was cancelled: 0.01 ETH at 1,500. Nothing was bought.',
    'Your order did reach the exchange in ETH, and the price had moved: nothing was bought or sold.',
  ])
    assert.equal(answered(less), 'refused', less);
});
