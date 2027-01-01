/**
 * The loan on coins that comes near its liquidation (`loan`), for Home's first line and the desk. It speaks from 10% on and, so that a price that hovers
 * there doesn't bring it and take it away, until 15% again: the steps of a trade, and of the message to a closed app (`urgent-notice-watch.ts`).
 */
import { NEAR_LIQUIDATION, NEAR_LIQUIDATION_AGAIN } from '@intafaced/contracts/no-stop-gate';
import type { VenueLoan } from '@intafaced/contracts/trade-venue-door';
import { cmp, sign } from '../../base/dec.ts';
import { liquidationAt, wayLeft } from '../../base/loan.ts';
import type { Known, Live, Time } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { derive, has, type Answer, type Get } from '../store.ts';

/** So long the last answer still counts while the exchange gives no new one. */
const OLD_MS = 2 * 60_000;
const NOTHING: Known<Line | null> = { is: 'known', value: null, at: 0 };
const BORROW = { open: 'borrow' } as const;

const UNREAD: Line = {
  id: 'loan:unread',
  moment: 'open',
  urgency: 'unprotected',
  words: 'We can’t read how close your loan is to liquidation right now.',
  button: 'Open Borrow',
  press: BORROW,
  stake: '0',
  until: null,
  unread: true,
};

/** `near`: it was said already, and stays until the coins are well away. Null: nothing is to be said. */
export function loanLine({ owed, coins, sells }: Pick<VenueLoan, 'owed' | 'coins' | 'sells'>, near: boolean): Line | null {
  if (!sells || sign(owed) <= 0) return null;
  const { fall, price } = sells;
  if (fall === null) return UNREAD;
  if (cmp(fall, near ? NEAR_LIQUIDATION_AGAIN : NEAR_LIQUIDATION[0]) >= 0) return null;
  const behind = coins.filter((one) => sign(one.pledged) > 0),
    [only] = behind,
    way = wayLeft(fall);
  // Without the debt: these words also go to a locked screen, where somebody else can read them.
  return {
    // The push of our server names its first message the same way (`dispatch.ts`), so that the two never ring one after the other.
    id: 'loan:near',
    moment: 'open',
    words:
      sign(fall) <= 0
        ? `Your collateral is at its liquidation price. The exchange can sell it now to repay your loan.`
        : only && behind.length === 1 && price !== null
          ? `${only.asset} is ${way} from $${liquidationAt(price)}. Below that, the exchange can sell it to repay your loan.`
          : `Your collateral is ${way} from liquidation. Below that, the exchange can sell it to repay your loan.`,
    button: 'Repay',
    press: BORROW,
    stake: owed,
    until: null,
    figures: [{ name: 'liquidation_distance', amount: fall, unit: 'share' }],
  };
}

export function createLoanLine({
  owes,
  loan,
  whose,
  now = Date.now,
}: {
  /** Whether the trading account owes anything. Without a debt no loan is asked for. Null: that can't be read, so the loan itself is asked. */
  readonly owes: (get: Get) => boolean | null;
  readonly loan: (get: Get) => Answer<Pick<VenueLoan, 'owed' | 'coins' | 'sells'>>;
  readonly whose: (get: Get) => string;
  readonly now?: () => Time;
}): Live<Line | null> {
  let said: string | null = null;
  /** Whose loan was seen, for when nothing at all can be read. */
  let owing: string | null = null;
  return derive((get): Known<Line | null> => {
    const who = whose(get),
      owed = owes(get);
    if (owed === false) {
      said = owing = null;
      return NOTHING;
    }
    if (owed) owing = who;
    const read = loan(get);
    if (!has(read) && owing !== who) return NOTHING;
    if (has(read) && sign(read.value.owed) > 0) owing = who;
    if (!has(read)) return read.missing === 'loading' ? { is: 'loading' } : { is: 'known', value: UNREAD, at: 0 };
    if (read.late && now() - read.at > OLD_MS) return { is: 'known', value: UNREAD, at: read.at };
    const line = loanLine(read.value, said === who);
    if (line !== UNREAD) said = line ? who : null;
    return { is: 'known', value: line, at: read.at };
  });
}
