/** What a command, the card and the sign in the menu bar show. All of them ask here, so they can't differ. */
import type { WorstDayMove } from '../../customer/src/next/base/worst-day';
import { openIn, symbolOf } from './engine/account';
import { tell, type Told } from './engine/tell';
import { kept } from './keep';
import { look, type Look } from './look';
import { Notes, inTurn, wasBusy } from './notes';

export type Shown =
  | { readonly is: 'no address' }
  /** Nothing is known now. An answer from before is never shown in its place. */
  | { readonly is: 'no answer'; readonly words: string }
  /** The rest is read as soon as more may be asked. */
  | { readonly is: 'wait'; readonly words: string; readonly until: number }
  | { readonly is: 'told'; readonly address: string; readonly told: Told };

/** Raycast gives a card half a minute for everything. */
const PATIENCE = 25_000;
const SILENT = 'Hyperliquid didn’t answer, so I don’t know how your trades stand.';
const BUSY = 'Hyperliquid is too busy to answer right now. I don’t ask again by myself. Press “Check Again” when you want to know.';
const ENOUGH = 'I’ve asked Hyperliquid as much as I may in one minute. The rest comes by itself in about a minute.';
/** The app's sentence while it has no history for the worst day. */
const NO_HISTORY = /A 10% (?:fall|rise) would cost/;

/** `byPerson`: somebody pressed something. After the exchange refused, nothing else asks it again. */
export async function ask(byPerson: boolean, by: Look = look): Promise<Shown> {
  const mine = await kept();
  if (mine === null) return { is: 'no address' };
  if (!byPerson && (await wasBusy())) return { is: 'no answer', words: BUSY };
  const { address, known } = mine;
  let late: NodeJS.Timeout | undefined;
  const silence = new Promise<never>((_, no) => {
    late = setTimeout(() => no(new Error(SILENT)), PATIENCE);
  });
  const once = async (): Promise<Shown> => {
    const notes = await Notes.open();
    try {
      let primaryCoin: string | null = null;
      const { reading, worstDay, worstDays } = await by(address, notes, (reading) => {
        const { safe } = tell(reading, known);
        if (!NO_HISTORY.test(safe.why)) return null;
        const open = openIn(reading.account);
        const primary = open.find((one) => [one.coin, symbolOf(one.coin)].includes(safe.market ?? '')) ?? null;
        if (!primary) return null;
        primaryCoin = primary.coin;
        if (primary.marginOwn) return primary.coin;
        const listOf = (c: string) => (c.includes(':') ? c.slice(0, c.indexOf(':')) : '');
        const unified = reading.account.terms.marginMode === 'one for all';
        const hasStop = (c: string) =>
          reading.account.orders.some((o) => o.coin === c && o.closesOnly && o.kind === 'stop' && !o.triggersLimit);
        const bareSiblings = open
          .filter((one) => !one.marginOwn && (unified || listOf(one.coin) === listOf(primary.coin)) && !hasStop(one.coin))
          .map((one) => one.coin);
        return [primary.coin, ...bareSiblings.filter((c) => c !== primary.coin)];
      });
      const wdMap: Record<string, WorstDayMove> = {};
      if (worstDays) {
        for (const [c, move] of Object.entries(worstDays)) wdMap[symbolOf(c)] = move;
      } else if (primaryCoin && worstDay) {
        wdMap[symbolOf(primaryCoin)] = worstDay;
      }
      return { is: 'told', address, told: tell(reading, known, Object.keys(wdMap).length > 0 ? wdMap : null) };
    } catch {
      if (notes.short === 'minute') return { is: 'wait', words: ENOUGH, until: notes.freeAt() };
      return { is: 'no answer', words: notes.short === 'busy' ? BUSY : SILENT };
    } finally {
      await notes.save();
    }
  };
  try {
    return await Promise.race([inTurn(once), silence]);
  } catch {
    return { is: 'no answer', words: SILENT };
  } finally {
    clearTimeout(late);
  }
}
