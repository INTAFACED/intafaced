/** Answers for common questions, the same for everybody. A topic is here only when what it speaks of works here. */
import { startA, stopNoun, STOPS } from '../../base/stop-words';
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
    `How ${STOPS} work`,
    [
      `${startA(stopNoun('long'))} (stop loss on a long or coin, or ${stopNoun('short')} on a short) sends an order that closes your position once the price gets there.`,
      'It rests at the exchange, so it works with this page closed.',
      'In a fast market it can fill at a worse price than the one you set.',
    ],
    DESK,
    'stop loss sl auto-sell auto-close protect offline closed laptop',
  ),
  topic(
    'liquidation',
    'Liquidation',
    [
      'When the money behind a position falls below what the exchange asks for, the exchange closes it.',
      'The price where that happens is an estimate. With cross margin your other positions move it.',
    ],
    DESK,
    'liquidated liq margin call lost everything',
  ),
  topic(
    'fees',
    'Trading costs',
    [
      'The review shows the estimated fee before you send. Each fill shows the fee you really paid.',
      'Perpetuals also pay or earn funding while you hold them.',
    ],
    DESK,
    'fee cost commission price funding maker taker tier',
  ),
  topic(
    'withdraw',
    'Withdrawals',
    [
      'Money that stands behind a position or an order can’t leave until that is closed.',
      'Check the network, the address and the fee. A transfer to a wrong address can’t be undone.',
    ],
    MONEY,
    'withdraw withdrawal send cash out payout address',
  ),
  topic(
    'late',
    'Delayed transfers',
    ['Money shows where a transfer stands.', 'Don’t send it a second time while the first is on its way.'],
    MONEY,
    'deposit missing pending stuck delayed late arrive',
  ),
  topic(
    'refused',
    'Declined orders',
    ['The order says why it didn’t go through.', 'Most often there was too little free margin, or the price had moved on.'],
    DESK,
    'order rejected refused declined failed not filled cancelled',
  ),
  topic(
    'hacked',
    'Account compromised',
    [
      'Freeze your account in Security first.',
      'Then end the sessions you don’t know.',
      'Nobody of ours asks for a password, a code or recovery words.',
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
