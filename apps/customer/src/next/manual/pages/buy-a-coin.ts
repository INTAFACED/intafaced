import type { Page } from '../kinds.ts';

export default {
  id: 'buy-a-coin',
  title: 'Buy and sell a coin',
  part: 'Start here',
  asked: [
    'buy a coin',
    'sell a coin',
    'buy bitcoin',
    'buy btc',
    'buy crypto',
    'buy coins',
    'spot',
    'spot trading',
    'swap',
    'convert',
    'own a coin',
    'dca',
    'recurring buy',
    'recurring buys',
    'buy every week',
    'regular buys',
    'orders from your own wallet',
    'order from your own wallet',
  ],
  answers: [
    {
      title: 'Open it and press Buy',
      says: 'Type the dollars, read the review and hold the button. Without a **Buy** button you can only trade its price, with **Long** or **Short**.',
      asked: [
        'how do i buy',
        'how do i buy something',
        'how do i buy a coin',
        'how do i buy crypto',
        'how do i buy bitcoin',
        'how do i buy btc',
      ],
    },
    {
      title: 'Sell a coin, or close a trade',
      says: 'Open the coin, press **Sell** and choose how much. A long or a short ends with **Close**.',
      asked: ['how do i sell', 'how do i sell something', 'how do i sell a coin', 'how do i sell my bitcoin', 'how do i sell my coins'],
    },
  ],
  about: ['Buy and sell a coin', 'Orders from the own wallet'],
  opens: 'Buying a coin makes it yours, with no leverage and no liquidation. You can lose what you paid for it, and never more.',
  parts: [
    {
      title: 'Buy one',
      has: [
        {
          steps: [
            'Open the coin from Markets or Search, and press **Buy**. A coin without that button can’t be owned here. You can only trade its price.',
            'Type an amount in dollars, or press the coin’s name beside the field to type it in coins.',
            'Choose **Market**, or **Limit** to wait for a lower price.',
            'Press **Review**. It shows the expected price, the worst price it accepts, the fee and what you get.',
            'Hold the button. Until then nothing is sent.',
          ],
        },
        'In Search on Home, `buy $50 of btc` fills in the same form. The smallest buy is about $10.',
      ],
    },
    {
      title: 'Sell it',
      has: [
        'Open the coin and press **Sell**. Choose **A quarter**, **Half** or **All of it**, or type an amount. The dollars land in Trading.',
        'On the coin’s page you can also set a [stop loss](stop-loss) and a take profit. They sell the coin by themselves at your price.',
      ],
    },
    {
      title: 'Pay from your own wallet',
      has: [
        'For some coins, such as ETH, the form offers **From my wallet**. The money stays in [your wallet](wallets) until the order trades, and the coin lands there.',
        {
          facts: [
            ['Market', 'fills right away.'],
            ['Limit', 'waits up to three months for your price.'],
            ['Recurring', 'buys for the same amount each day, each week or every 30 days, as often as you choose.'],
            ['Stop loss', 'sells once the price has dropped to your stop price. It sells in full or not at all.'],
          ],
        },
        'Your wallet signs the order, and a permission for the amount it may take. The permission costs a small network fee. To stop an order, open Money and press it under **From your wallet**.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            [
              'You get slightly less than you typed.',
              'The [fee](fees) is taken from the coin you buy, and from the dollars when you sell.',
            ],
            ['A tiny rest can stay behind.', 'Coins trade in fixed steps. The form says what is left over.'],
            [
              'A coin in Trading can’t leave as a coin.',
              'Sell it first, then [take out the dollars](move-money). One bought from your wallet is already there.',
            ],
            ['An order that waits keeps its dollars aside.', 'Cancel it on the coin’s page to have them back.'],
            [
              'Recurring buys and this stop loss need our service.',
              'If it isn’t running at that moment, a buy is left out and nothing is sold. So don’t rely on that sale as your only protection.',
            ],
          ],
        },
      ],
    },
    {
      title: 'How you know it worked',
      has: ['The receipt says **Bought**, with the price and the fee. The coin then stands on Home under **What you own**.'],
    },
  ],
  act: { words: 'Choose a coin', desktop: { room: 'markets' }, phone: { room: 'markets' } },
  next: ['stop-loss', 'fees', 'wallets'],
} satisfies Page;
