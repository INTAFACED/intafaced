/** What a command, the card and the sign in the menu bar show. All of them ask here, so they can't differ. */
import { bareTrades } from '../../customer/src/next/base/command/questions';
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
const NO_HISTORY = /[Aa] 10% (?:drop|fall|rise) would cost/;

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
      const { reading, worstDays } = await by(address, notes, (reading) => {
        const { safe, hurt } = tell(reading, known);
        if (!NO_HISTORY.test(safe.why)) return [];
        // The one named so far comes first. The others too, because the one is named whose own worst day would cost most.
        const markets = [safe.market, ...bareTrades(safe.market, hurt.list).map(({ market }) => market)];
        const open = openIn(reading.account);
        return [
          ...new Set(markets.flatMap((market) => open.find((one) => [one.coin, symbolOf(one.coin)].includes(market ?? ''))?.coin ?? [])),
        ];
      });
      const byMarket = Object.fromEntries([...worstDays].map(([coin, move]) => [symbolOf(coin), move]));
      return { is: 'told', address, told: tell(reading, known, byMarket) };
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
