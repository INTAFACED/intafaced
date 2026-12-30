/**
 * What a sentence may still say while the account behind it can't be read. Its sources keep the figures of the last reading, so a loss, a missing stop or a
 * button that names an amount would stand there as if it were of now. The sentence stays, under its own `id`: whoever put it away has put it away, and
 * once the account is read again the whole one is back in its place.
 */
import { cmp, round } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import { oldSince, readAt } from '../../base/old.ts';
import { opensAt } from '../../base/reviews.ts';
import { still } from '../../base/still.ts';
import type { Known, Time } from '../../plug.ts';
import type { Facts, Line } from '../../plug/lines.ts';

const since = (...of: readonly (Known<unknown> | undefined)[]): Time | null => oldSince(...of.map((one) => one && still(one)));

/** A trade that needed something when it was read last. Whether it still does, and what that could cost, nobody can say. */
function ofTrade(line: Line, facts: Facts): Line {
  const at = since(facts.positions, facts.orders, facts.dangers, facts.account, facts.leaving, facts.walk);
  // this one says already that it can't be read, and names no amount
  if (at === null || line.id.endsWith(':unread')) return line;
  const { figures: _, ...rest } = line;
  const market = line.market ?? null;
  const listed = 'value' in facts.markets ? facts.markets.value.find((one) => one.id === market)?.base : undefined;
  const coin = market && (listed ?? market.replace(/^.*:/, '').replace(/-.*$/, ''));
  return {
    ...rest,
    words: `${coin ? `${coin}: current` : 'Your current'} risk can’t be confirmed. Your account was last read ${readAt(at, facts.now)}.`,
    button: market ? 'Check trade' : null,
    press: market ? { open: 'desk', market } : null,
    stake: '0',
    unread: true,
  };
}

/** A limit that was reached stays reached until the next day. What was lost since nobody knows, and no limit is offered from a loss of before. */
function ofDay(line: Line, facts: Facts): Line | null {
  if (line.unread) return line;
  const offers = line.press !== null;
  if (since(facts.rules, offers ? facts.account : undefined) === null) return line;
  const limit = facts.rules && 'value' in facts.rules ? facts.rules.value.dayLoss.now : null;
  if (offers || !limit) return null;
  const whole = cmp(round(limit.most, 0, 'floor'), limit.most) === 0;
  return {
    ...line,
    words: `Reached the $${money(limit.most, { places: whole ? 0 : 2 })} limit you set today. ${limit.hard && line.until !== null ? `No new trades until ${opensAt(line.until, facts.now)}.` : 'Closing still works.'}`,
    stake: limit.most,
    figures: [{ name: 'day_limit', amount: limit.most, unit: 'USDC' }],
  };
}

/** The same sentence where all of it is of now. Null: there is nothing left that could be said. */
export function ofNow(line: Line, facts: Facts): Line | null {
  return line.moment === 'leave' ? ofTrade(line, facts) : line.moment === 'day' ? ofDay(line, facts) : line;
}
