/**
 * What a question of somebody who isn't signed in is about, and so who answers it. The account they begin with lives in this browser alone: a question
 * about it is answered here and never sent. What anybody may read of the market goes out as it always did.
 */
import { ACCOUNT_LOOK_BEFORE, ACCOUNT_LOOK_BOOKS, ACCOUNT_LOOK_READ } from '@intafaced/contracts/trade-account-copy-procedures';
import { REPLAY_LOOKUP, REPLAY_RUN, REPLAY_SCENARIO } from '@intafaced/contracts/trade-replay-procedures';

/** What our service says of the market to everybody. Every other address below `/venue/` is about an account, or changes one. */
const PUBLIC: ReadonlySet<string> = new Set(
  (
    'analytics chart-candles chart-markets fees funding-history insurance-fund liquidation-alerts margin-rules market-states open-interest ' +
    'price-history public-book public-book/stream public-marks/stream public-trades public-trades/stream risk-limits spot-candles spreads staking ' +
    'tickers vaults'
  ).split(' '),
);
/** Somebody's public account and a recorded hour are read without having an account here, and the question says nothing of the one in this browser. */
const LOOKS: ReadonlySet<string> = new Set(
  [ACCOUNT_LOOK_READ, ACCOUNT_LOOK_BEFORE, ACCOUNT_LOOK_BOOKS, REPLAY_SCENARIO, REPLAY_LOOKUP, REPLAY_RUN].map(({ path }) => path),
);
/** About an account without naming it: an action has only its own name. */
const OF_AN_ACTION = /^venueAction\./;

export interface Question {
  readonly method: string;
  /** The address on our own server, with what stands behind the question mark. */
  readonly url: string;
  readonly body: string | null;
}
export type Answers = 'here' | 'our service' | 'nobody';

export const VENUE = '/api/v1/venue';
export const TRADE = '/api/trade/trpc/';

const plain = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Whether a question names this account, wherever in it. */
export const isAbout = ({ url, body }: Question, address: string): boolean =>
  `${plain(url)} ${body ?? ''}`.toLowerCase().includes(address.toLowerCase());

/** `address`: the account of this browser. */
export function answersOf(question: Question, address: string): Answers {
  const { method, url } = question;
  const [path = ''] = url.split('?', 1);
  const names = isAbout(question, address);
  if (path.startsWith(`${VENUE}/`)) return method === 'GET' && !names && PUBLIC.has(path.slice(VENUE.length + 1)) ? 'our service' : 'here';
  if (path.startsWith(TRADE)) {
    const of = plain(path.slice(TRADE.length));
    if (names || OF_AN_ACTION.test(of)) return 'here';
    return method === 'GET' || LOOKS.has(of) ? 'our service' : 'nobody';
  }
  return names ? 'nobody' : 'our service';
}
