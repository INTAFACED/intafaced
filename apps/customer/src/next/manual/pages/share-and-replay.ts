import type { Page } from '../kinds.ts';

export default {
  id: 'share-and-replay',
  title: 'Share a trade, or play it again',
  part: 'Trade',
  asked: [
    'share',
    'share a trade',
    'share a result',
    'share pnl',
    'trade link',
    'picture of a trade',
    'shared trade',
    'replay',
    'replay a trade',
    'costliest ten minutes',
    'what if i had closed',
    'recorded trade',
    'demo trade',
    'replay from a candle',
    'bar replay',
    'practise on the past',
  ],
  answers: [
    {
      title: 'Replay any candle',
      says: 'On the Desk, right-click a candle and choose **Replay from this candle**. On the phone, open a coin, press **More** under its chart, then Replay. What came next stays hidden.',
      asked: [
        'how do i practice on old prices',
        'how do i practise on old prices',
        'can i practice on past prices',
        'can i practise on past prices',
        'how do i replay the chart',
        'can i go back in time',
      ],
    },
  ],
  about: ['Share a trade', 'Replay a trade', 'Replay from a candle', 'Ten recorded minutes'],
  opens:
    'Send somebody a picture or a link of one trade. Or go back to your worst ten minutes, decide differently, and see what would have happened.',
  parts: [
    {
      title: 'Send a link of an open trade',
      has: [
        {
          steps: [
            'On the Desk, press the pencil under **SL / TP**, then **Share this trade**. On the phone, open the trade and press **More**, then **Share**.',
            'Read what the link gives away. It stands beside it.',
            'Press **Copy link** and send it yourself. We send nothing.',
          ],
        },
        'Whoever opens it sees the market, the side, the entry, the stop, and where the price is now. They can start the same trade with their own money and their own size. Nothing happens until they have read a review and confirmed it.',
      ],
    },
    {
      title: 'Save a picture of a closed trade',
      has: [
        'On the Desk, open **History**, then **Closed trades**, and press **Picture** beside the trade. It shows the result in percent, after fees. Amounts stand on it only if you switch on **With dollars**.',
      ],
    },
    {
      title: 'Play ten minutes again',
      has: [
        {
          steps: [
            'Type `replay` in Search and open **Your costliest ten minutes**.',
            'The desk stands as it did at that moment, and what came next is hidden.',
            'Change one thing: close, close half, or move the stop.',
            'Confirm, and watch both versions run beside each other.',
          ],
        },
        'At the end you see the difference in dollars, and how much of it was price and how much fees. **Try another decision** starts again.',
      ],
    },
    {
      title: 'Go back to any candle',
      has: [
        {
          steps: [
            'On the Desk, right-click a candle and choose **Replay from this candle**. On the phone, press **More** under a coin’s chart, then **Replay**, and tap the candle.',
            'Everything stands at that moment. What came next shows nowhere.',
            'Step to the next candle, or play them. Trade as always: the $10,000 there aren’t real.',
            'Press **Back to now** when you have seen enough.',
          ],
        },
      ],
    },
    {
      title: 'Without trades of your own',
      has: [
        'Ten minutes need a trade of yours that stayed open that long. Until then, press **Try a recorded session** there.',
        'Or type `take over a recorded trade` in Search. You get a real trade from the past in a dangerous moment, and decide: take half out, set a stop, turn it around or close. It isn’t your money, and the screen says so.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['A replay touches nothing.', 'No order is sent, and your account stays as it is.'],
            [
              'Its prices are an estimate.',
              'It assumes that the whole size fills at the best price. In a real market a large order gets a worse one. **What is estimated** lists the rest.',
            ],
            ['One candle touched stop and target?', 'Then the stop counts.'],
            ['One good ending proves nothing.', 'The same decision can lose the next time.'],
            ['A link can’t be taken back.', 'Whoever has it can open it.'],
          ],
        },
      ],
    },
  ],
  next: ['results', 'close', 'stop-loss'],
} satisfies Page;
