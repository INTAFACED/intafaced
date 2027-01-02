/** Their wallets that aren't open, in one sentence each: what lies there is in the total, and nobody can trade or pay with it from the open one. */
import { cmp } from './dec.ts';
import type { Dec, Live, Plug } from '../plug.ts';
import type { Elsewhere, Gap } from '../plug/money.ts';

const some = (one: Dec | null | undefined): one is Dec => one != null && cmp(one, '0.01') >= 0;
/** What a list calls it. */
export const walletName = ({ address, ours }: Pick<Elsewhere, 'address' | 'ours'>): string =>
  ours ? 'INTAFACED wallet' : `Wallet ${address.slice(0, 6)}…${address.slice(-4)}`;
const shortOf = ({ address, ours }: Pick<Elsewhere, 'address' | 'ours'>): string =>
  ours ? 'INTAFACED wallet' : `wallet ${address.slice(0, 6)}…${address.slice(-4)}`;
export interface CoinThere {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  readonly cents: Dec;
}
/** What of one coin lies in their wallets that aren't open. It is theirs like the rest, and nothing of it can be sold or sent from the open one. */
export const coinThere = (all: readonly Elsewhere[], asset: string | undefined): readonly CoinThere[] =>
  all.flatMap((one) =>
    one.copy || !one.coins
      ? []
      : one.coins
          .filter((coin) => coin.asset === asset && cmp(coin.amount, '0') > 0)
          .map(({ where, amount, cents }) => ({
            id: `${one.address}-${where}`,
            name: where === 'wallet' ? `In your ${shortOf(one)}` : `In the trading account of your ${shortOf(one)}`,
            amount,
            cents,
          })),
  );
const NO_ROWS: readonly Elsewhere[] = [];
export function elsewhereNow(plug: Pick<Plug, 'money'>): readonly Elsewhere[] {
  const now = plug.money?.elsewhere?.read();
  return now && 'value' in now ? now.value : NO_ROWS;
}
/** `shown`: an amount as the screen writes it. `de`: somebody asked in German. */
export function elsewhereSays(one: Elsewhere, shown: (amount: Dec) => string, de = false): string {
  if (de) return inGerman(one, shown);
  const { wallet, trading, onItsWay, copy } = one;
  const it = shortOf(one);
  if (copy) return `Your ${it} trades with a copied account, so nothing of it is counted here`;
  const silent =
    wallet === null && trading === null
      ? `Your ${it} couldn’t be read and isn’t counted here`
      : wallet === null
        ? `Your ${it} couldn’t be read, so only its trading account is counted here`
        : trading === null
          ? `The trading account of your ${it} couldn’t be read and isn’t counted here`
          : null;
  const has =
    some(wallet) && some(trading)
      ? `${shown(wallet)} of the total is in your ${it} and ${shown(trading)} in its trading account`
      : some(wallet)
        ? `${shown(wallet)} of the total is in your ${it}`
        : some(trading)
          ? `${shown(trading)} of the total is in the trading account of your ${it}`
          : null;
  const goes = some(onItsWay) ? `${shown(onItsWay)} of the total is on its way between your ${it} and another place of yours` : null;
  return [has, goes, silent].filter((each) => each !== null).join('. ');
}
function inGerman({ address, ours, wallet, trading, onItsWay, copy }: Elsewhere, shown: (amount: Dec) => string): string {
  const it = ours ? 'INTAFACED-Wallet' : `Wallet ${address.slice(0, 6)}…${address.slice(-4)}`;
  if (copy) return `Deine ${it} handelt mit einem kopierten Konto, davon ist hier nichts mitgezählt`;
  const silent =
    wallet === null && trading === null
      ? `Deine ${it} konnte nicht gelesen werden und ist hier nicht mitgezählt`
      : wallet === null
        ? `Deine ${it} konnte nicht gelesen werden, mitgezählt ist nur ihr Handelskonto`
        : trading === null
          ? `Das Handelskonto deiner ${it} konnte nicht gelesen werden und ist hier nicht mitgezählt`
          : null;
  const lies = [
    some(wallet) ? `${shown(wallet)} in deiner ${it}` : null,
    some(trading) ? `${shown(trading)} im Handelskonto deiner ${it}` : null,
    some(onItsWay) ? `${shown(onItsWay)} unterwegs zwischen deiner ${it} und einem anderen Ort von dir` : null,
  ].filter((each) => each !== null);
  return [lies.length > 0 ? `Davon ${lies.length > 1 ? 'sind' : 'liegen'} ${lies.join(' und ')}` : null, silent]
    .filter((each) => each !== null)
    .join('. ');
}
/** What is missing of the total over all their wallets. `money.gaps` says it of the open one, for whoever trades or pays. */
export const missingOf = (plug: Pick<Plug, 'money'>): Live<readonly Gap[]> | undefined => plug.money?.missing ?? plug.money?.gaps;
