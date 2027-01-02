import { compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import { RealMoneyRefusedError } from './refused.js';

/** `trade`: orders that open or grow a trade. `send`: money that leaves a made wallet. */
export const REAL_MONEY_PURPOSES = ['trade', 'send'] as const;
export type RealMoneyPurpose = (typeof REAL_MONEY_PURPOSES)[number];

/** What both founders sign. The text is the release itself: a wallet shows every word of it before the yes. */
export interface RealMoneyRelease {
  /** The exact commit the program was built from, 40 hex digits. */
  readonly commit: string;
  readonly network: 'mainnet';
  readonly allows: readonly RealMoneyPurpose[];
  /** Lower case. Nobody else can open anything. */
  readonly accounts: readonly string[];
  /** In US dollars: one order, or one amount sent. */
  readonly largest: Amount;
  /** In US dollars, over any 24 hours and all accounts together. Trading and sending are counted apart. */
  readonly largestPerDay: Amount;
  readonly endsAt: Date;
}

const TITLE = 'INTAFACED: this build may move real money';
const COMMIT = /^[0-9a-f]{40}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** What the total for a day holds and what it can't, in the words that both founders sign. */
const COVERS: Record<RealMoneyPurpose, string> = {
  trade: 'The total for trading counts every order that opens or grows a trade. Closing one is never held back.',
  send:
    'The total for sending counts every payment and refund that this app gives out, and every transfer that a seller says was for a sale. ' +
    'What somebody sends without this app it can neither stop nor count before that.',
};

const second = (at: Date): string => at.toISOString().replace('.000Z', 'Z');

/** The one way to write a release. Whoever signs, signs these bytes. */
export function releaseText(release: RealMoneyRelease): string {
  return [
    TITLE,
    `Commit: ${release.commit}`,
    `Network: ${release.network}`,
    `Allows: ${release.allows.join(', ')}`,
    `Accounts: ${release.accounts.join(', ')}`,
    `Largest single amount: ${formatAmount(release.largest)} USD`,
    `Largest total in 24 hours: ${formatAmount(release.largestPerDay)} USD`,
    ...release.allows.map((purpose) => COVERS[purpose]),
    `Ends: ${second(release.endsAt)}`,
  ].join('\n');
}

const unreadable = (detail: string) => new RealMoneyRefusedError('release_unreadable', detail);

function positiveUsd(text: string, what: string): Amount {
  const figure = /^(\d+(?:\.\d+)?) USD$/.exec(text)?.[1];
  if (figure === undefined) throw unreadable(`${what} is not an amount in USD`);
  let amount: Amount;
  try {
    amount = parseAmount(figure);
  } catch {
    throw unreadable(`${what} is not an amount in USD`);
  }
  if (compare(amount, ZERO) <= 0) throw unreadable(`${what} is zero`);
  return amount;
}

/** Reads a release, and takes only the text that `releaseText` writes: one space more, and it is refused. */
export function parseRelease(text: string): RealMoneyRelease {
  const [title, ...all] = text.split('\n');
  if (title !== TITLE) throw unreadable('it does not begin as a release does');
  const names = ['Commit', 'Network', 'Allows', 'Accounts', 'Largest single amount', 'Largest total in 24 hours', 'Ends'];
  // What the total covers says itself: the whole text is held to the one way of writing it, below.
  const lines = all.filter((line) => !Object.values(COVERS).includes(line));
  if (lines.length !== names.length) throw unreadable(`it has ${lines.length} lines after the first, not ${names.length}`);
  const values = names.map((name, i) => {
    const line = lines[i] ?? '';
    if (!line.startsWith(`${name}: `)) throw unreadable(`line ${i + 2} is not "${name}"`);
    return line.slice(name.length + 2);
  });
  const [commit = '', network = '', allowed = '', named = '', largestText = '', dayText = '', ends = ''] = values;
  if (!COMMIT.test(commit)) throw unreadable('the commit is not 40 hex digits');
  if (network !== 'mainnet') throw new RealMoneyRefusedError('other_network');
  const allows = REAL_MONEY_PURPOSES.filter((purpose) => allowed.split(', ').includes(purpose));
  if (allows.length === 0) throw unreadable('it allows nothing');
  const accounts = named.split(', ');
  if (accounts.some((account) => !ADDRESS.test(account))) throw unreadable('an account is not an address in lower case');
  if (new Set(accounts).size !== accounts.length) throw unreadable('an account is named twice');
  const largest = positiveUsd(largestText, 'the largest single amount');
  const largestPerDay = positiveUsd(dayText, 'the largest total');
  const endsAt = new Date(ends);
  if (Number.isNaN(endsAt.getTime())) throw unreadable('the end is not a time');
  const release: RealMoneyRelease = { commit, network, allows, accounts, largest, largestPerDay, endsAt };
  if (releaseText(release) !== text) throw unreadable('it is not written the one way a release is written');
  return release;
}
