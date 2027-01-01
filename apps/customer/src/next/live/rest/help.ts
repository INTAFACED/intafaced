/** Answers for common questions, the same for everybody. A topic is here only when what it speaks of works here. */
import type { Topic } from '../../plug/rest';

interface Known extends Topic {
  /** The words people use for it. */
  also: string;
}
const topic = (id: string, title: string, text: readonly string[], go: Topic['go'], also: string): Known => ({ id, title, text, go, also });
const DESK = { words: 'Open Desk', to: 'desk' } as const;
const MONEY = { words: 'Open Money', to: 'money' } as const;

/** What most people ask comes first. */
const TOPICS = [
  topic(
    'stop',
    'How stop losses work',
    [
      'A stop loss triggers an order to sell a long or buy back a short.',
      'An exchange stop stays active when you close the app.',
      'It may fill at a worse price or fail to fill.',
    ],
    DESK,
    'stop loss sl auto-sell auto-close protect offline closed laptop',
  ),
  topic(
    'liquidation',
    'Liquidation',
    [
      'The exchange can liquidate a position if margin falls below the maintenance requirement.',
      'The liquidation price is an estimate. Other cross-margin positions can change it.',
    ],
    DESK,
    'liquidated liq margin call lost everything',
  ),
  topic(
    'fees',
    'Trading costs',
    ['Review shows the estimated fee. Fills show actual fees.', 'You may also pay or receive funding on perpetuals.'],
    DESK,
    'fee cost commission price funding maker taker tier',
  ),
  topic(
    'withdraw',
    'Withdrawals',
    [
      'You can’t withdraw funds reserved for positions or open orders.',
      'Check the network, the address and the fee. A transfer to a wrong address can’t be undone.',
    ],
    MONEY,
    'withdraw withdrawal send cash out payout address',
  ),
  topic(
    'late',
    'Delayed transfers',
    ['Check the transfer status in Money.', 'Don’t resend a pending transfer.'],
    MONEY,
    'deposit missing pending stuck delayed late arrive',
  ),
  topic(
    'refused',
    'Rejected orders',
    ['Check the order for the rejection reason.', 'Possible causes include insufficient margin or a price change.'],
    DESK,
    'order rejected refused declined failed not filled cancelled',
  ),
  topic(
    'hacked',
    'Account compromised',
    [
      'Freeze your account in Security first.',
      'Then end the sessions you don’t know.',
      'Never share your password, verification codes or recovery phrase.',
    ],
    { words: 'Open Security', to: 'security' },
    'hacked stolen compromised freeze phishing scam someone else lost phone',
  ),
] as const;

const plain = TOPICS.map(({ id, title, text, go }): Topic => ({ id, title, text, go }));
const SMALL = new Set(['the', 'my', 'is', 'to', 'do', 'does', 'how', 'what', 'why', 'can', 'an', 'of', 'in', 'it', 'was']);
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const says = (text: string, word: string): boolean =>
  wordsOf(text).some((one) => one.startsWith(word) || (one.length > 3 && word.startsWith(one)));

/** The best first. No words: what most people ask. */
export function find(words: string): readonly Topic[] {
  const asked = wordsOf(words).filter((one) => one.length > 1 && !SMALL.has(one));
  if (asked.length === 0) return plain;
  const weigh = (one: Known): number =>
    asked.reduce(
      (sum, word) => sum + (says(one.title, word) ? 3 : 0) + (says(one.also, word) ? 3 : 0) + (says(one.text.join(' '), word) ? 1 : 0),
      0,
    );
  return TOPICS.flatMap((one, i) => ({ of: plain[i], weight: weigh(one) }))
    .filter((one) => one.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .flatMap(({ of }) => of ?? []);
}
