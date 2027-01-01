import type { Page } from '../kinds.ts';

export default {
  id: 'follow',
  title: 'Follow a trader',
  part: 'Find a trade',
  asked: ['follow a trader', 'follow', 'copy trading', 'copy a trader', 'copytrading', 'copy trader', 'follow somebody', 'mirror trading'],
  about: ['Follow a trader'],
  opens:
    'See what copying a public trader would have left you after every cost, and then copy them if you still want to. Many traders who gain would still have lost you money.',
  parts: [
    {
      title: 'Look at somebody',
      has: [
        {
          steps: [
            'Type `follow a trader` in Search, and open it.',
            'Paste the trader’s public address, which begins with 0x. Without one, press one of the examples.',
            'Choose your amount, how many days to look back, and how late your orders would arrive.',
            'Press **View results**. Reading a new trader takes some minutes, and you can leave meanwhile.',
          ],
        },
      ],
    },
    {
      title: 'Read the answer',
      has: [
        {
          facts: [
            [
              'Two amounts, not one.',
              'They are the worst and the best your money could have become. Nobody knows the exact prices you would have got.',
            ],
            ['**Their result**', 'is what the trader made. Below it stands each cost between theirs and yours.'],
            ['**Other start dates**', 'show whether it was luck to begin on that day.'],
            ['**Bitcoin return**', 'is what buying Bitcoin and leaving it alone would have made.'],
          ],
        },
      ],
    },
    {
      title: 'Copy them',
      has: [
        {
          steps: [
            'Choose a stop loss, 10% or 25% away from each entry. Without one it can’t be copied.',
            'Press **Copy trader** and read what the copy does. If the past was a loss, or too short to judge, you tick that you know it.',
            'Press **Start copying**. Your wallet signs.',
          ],
        },
        'The amount goes into an account of its own. The copy can use that and nothing else. The trader never holds your money and isn’t told.',
      ],
    },
    {
      title: 'What limits it',
      has: [
        {
          facts: [
            ['New trades only:', 'it never joins one the trader is in already.'],
            ['No borrowed money:', 'all copied trades together cost no more than your amount, whatever the trader’s [leverage](leverage).'],
            ['The end:', 'once half the amount is lost, it closes everything and stops for good.'],
          ],
        },
      ],
    },
    {
      title: 'Stop it',
      has: [
        'Press **Stop following**, then **Close positions and stop**. What is left stays in the copy’s own account until you press the button that brings it back.',
      ],
    },
    {
      title: 'What can surprise you',
      has: [
        {
          facts: [
            ['The past promises nothing.', 'These traders aren’t recommended by us.'],
            ['A stop loss doesn’t cap the loss exactly.', 'If a price jumps past it, you can lose more, up to the whole amount.'],
            ['You trade after them.', 'The price has often moved by then, and you pay the full [fee](fees) each time.'],
            ['Some trades are left out.', 'They are too small for your amount, or in a market that isn’t here. The page says which.'],
            ['The permission runs out.', 'After that nothing opens or closes until you let it go on. The page names the day.'],
          ],
        },
      ],
    },
  ],
  act: { words: 'Follow a trader', desktop: { room: 'follow' }, phone: { room: 'follow' } },
  next: ['test-an-idea', 'stop-loss', 'fees'],
} satisfies Page;
