import { useRef } from 'react';
import { useToastIfAny } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { useVenueAccount, useVenueApi } from '../../venue/VenueKit';
import { useEventTime } from '../../venue/venue-words';
import { isNotOffered, type VenueFill } from '../../venue-api';
import { useBalance } from './desk-view';
import { closingsSince, firedExit, newestFillAt, type FiredExit } from './fired-exits';
import { signedText } from './signed';
import { futuresVenueCopy } from './venue-copy';

const TOLD_KEY = 'intafaced.desk.exits-told:';
const HISTORY = '100';
const LISTED_WITHIN_MS = 60_000;
const EACH_TOLD = 2;

const unkept = new Map<string, number>();

function toldUntil(key: string): number | null {
  const here = unkept.get(key) ?? null;
  try {
    const kept = localStorage.getItem(key);
    return kept === null || !Number.isFinite(Number(kept)) ? here : Number(kept);
  } catch {
    return here;
  }
}

function keepTold(key: string, at: number): void {
  try {
    localStorage.setItem(key, String(at));
    unkept.delete(key);
  } catch {
    unkept.set(key, at);
  }
}

const turnOf = (result: string) => (result.startsWith('-') ? 'down' : /[1-9]/.test(result) ? 'up' : 'flat');

const oneTabAtATime = (key: string, run: () => Promise<void>): Promise<void> =>
  typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(key, run) : run();

export function FiredExits({ owner }: { owner: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const toasts = useToastIfAny();
  const venue = useVenueApi();
  const shown = useBalance();
  const time = useEventTime();
  const looking = useRef(false);
  const { fills } = useVenueAccount(owner, { positions: true });

  function tell(exit: FiredExit) {
    const { as, symbol, side, amount, price, trigger, at, result, fee, asset, stillOpen } = exit;
    const written = result === null ? null : signedText(displayAmount(result));
    const said = written === null ? null : shown(written);
    const done = { time: time(at), size: shown(displayAmount(amount)), price: shown(displayAmount(price)) };
    const words = [
      side === 'sell' ? t('Exit fired sold', done) : t('Exit fired bought', done),
      trigger === null ? null : t('Exit fired trigger', { price: shown(displayAmount(trigger)) }),
      said === null || fee === null || asset === null
        ? null
        : t('Exit fired result', { result: said, fee: shown(displayAmount(fee)), asset }),
      stillOpen === null
        ? t('Exit fired unsaid')
        : parseAmount(stillOpen) === 0n
          ? t('Exit fired closed')
          : t('Exit fired open', { size: shown(displayAmount(stillOpen)) }),
    ];
    toasts?.add({
      title: t(`Exit fired ${as}`, { symbol }),
      description: words.filter((one) => one !== null).join(' '),
      timeout: 0,
      ...(said !== null && said === written ? { signed: { words: said, direction: turnOf(result!) } } : {}),
    });
  }

  async function look(read: { asOf: string; value: readonly VenueFill[] }, key: string) {
    const until = toldUntil(key);
    const newest = newestFillAt(read.value);
    const closings = until === null ? [] : closingsSince(read.value, until);
    if (closings.length === 0) {
      if (until === null || newest > until) keepTold(key, newest);
      return;
    }
    const history = await venue.orderHistory(owner, { limit: HISTORY });
    if (!history.ok) {
      if (isNotOffered(history)) keepTold(key, newest);
      return;
    }
    const found = closings.map((closing) => ({ closing, exit: firedExit(closing, history.data.orders) }));
    const age = (at: string) => Date.parse(read.asOf) - Date.parse(at);
    if (found.some(({ closing, exit }) => exit === 'not-listed' && age(closing.last.filledAt) < LISTED_WITHIN_MS)) return;
    keepTold(key, newest);
    const exits = found.flatMap(({ exit }) => (exit === null || exit === 'not-listed' ? [] : [exit]));
    const each = exits.length > EACH_TOLD + 1 ? exits.slice(0, EACH_TOLD) : exits;
    if (each.length < exits.length)
      toasts?.add({ title: t('Exits fired more', { count: exits.length - each.length }), description: t('Exits fired where'), timeout: 0 });
    for (const exit of [...each].reverse()) tell(exit);
  }

  useWhenSet(toasts ? fills.data : null, (read) => {
    if (looking.current || document.hidden) return;
    looking.current = true;
    const key = `${TOLD_KEY}${owner.toLowerCase()}`;
    void oneTabAtATime(key, () => look(read, key)).finally(() => {
      looking.current = false;
    });
  });
  return null;
}
