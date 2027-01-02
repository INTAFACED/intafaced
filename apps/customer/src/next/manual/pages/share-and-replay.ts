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
            'On the Desk, right-click a candle and choose **Replay from this candle**. Or press the clock above the chart, then **From a candle…**, and press the last candle you want to see.',
            'The whole desk stands at that moment. What came next shows nowhere, also not in your indicators and drawings.',
            'Press the single step for the next candle, or play them at the speed you choose.',
            'Trade as always, with a stop and a target. Everything there says **Practice** and starts with $10,000 that aren’t yours.',
            'Press **Back to now** when you have seen enough. A real trade that is open stays one press away the whole time.',
          ],
        },
        'The exchange keeps fine candles only for a while: a few days of single minutes, months of hours. Where it has none, the chart says so.',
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
            [
              'Between two candles nobody knows the order.',
              'If one candle touched both your stop and your target, a practice trade counts the stop.',
            ],
            ['One good ending proves nothing.', 'The same decision can lose the next time.'],
            ['A link can’t be taken back.', 'Whoever has it can open it.'],
          ],
        },
      ],
    },
  ],
  next: ['results', 'close', 'stop-loss'],
} satisfies Page;
