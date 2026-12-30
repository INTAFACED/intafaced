/**
 * What a person keeps for the day we are gone: every transaction that ends what waits in their wallet and brings their money home, as a text. The app makes
 * each of them itself out of the wallet and the numbers of its orders. Nothing that a service wrote as an address or as data stands in it.
 */
import type { DeskView, WalletView } from '@intafaced/onchain-desk-contract';
import { homeStep, lowerHex, wayHomeOf } from '@intafaced/onchain-desk-contract/signed';
import { dayDate } from '../../../shared/time';
import { networkOf } from './items';
import { unitsOf } from './steps';

export function wayHomeFile({ wallet, desk, view, at }: { wallet: string; desk: DeskView; view: WalletView; at: number }): string {
  const me = lowerHex(wallet),
    { end, home } = wayHomeOf(me, view),
    coins = home.flatMap(({ token, ...gap }) => {
      const is = desk.tokens.find((t) => t.address.toLowerCase() === token.toLowerCase());
      return is ? [{ is, gap }] : [];
    }),
    there = coins.flatMap(({ is }) => {
      const text = view.balances.find((b) => b.token.toLowerCase() === is.address.toLowerCase())?.account ?? '0',
        units = unitsOf(text, is.decimals) ?? 0n;
      return units > 0n ? [homeStep({ address: lowerHex(is.address), symbol: is.symbol }, { to: me, units, text })] : [];
    }),
    steps = [...end, ...there],
    day = dayDate(at, undefined, at, { year: true });
  return [
    `The way home for the wallet ${wallet}`,
    `Saved on ${day}`,
    // Then it is needed most, so it is given all the same.
    ...(view.late
      ? ['When this was saved the newest blocks weren’t read yet. An order or an amount from the last hours may be missing by name.']
      : []),
    '',
    'Keep this. With it you end every order that waits in your wallet and bring your money home, also when INTAFACED is gone.',
    'Only your own wallet can send these, and there is no secret in here.',
    '',
    `Network: ${networkOf(desk) ?? 'number'} (${desk.chainId})`,
    '',
    'How: in your wallet choose "Send". Put in the address, 0 as the amount, and the long text as "data". Some wallets call that "hex data", and you',
    'may have to switch it on in the settings first. Send one after the other, in this order. Each costs a network fee.',
    ...steps.flatMap((s, i) => ['', `${i + 1}. ${s.label}`, `Address: ${s.to}`, `Data: ${s.data}`]),
    '',
    `What you order after ${day} isn't taken out by name, but it can't trade either once all of these are in. Save this again after a new order.`,
    '',
    'If there is another amount by then',
    `Your order account is ${view.account}. Look up on a block explorer what lies in it. The data is then the first text, the amount, and the last text, without`,
    'a space between them. The amount stands in the smallest units of the coin, as a hexadecimal number with zeros in front, 64 digits in all.',
    ...coins.flatMap(({ is, gap }) => [
      '',
      `${is.symbol} (1 ${is.symbol} is 1 with ${is.decimals} zeros)`,
      `Address: ${gap.to}`,
      `First text: ${gap.before}`,
      `Last text: ${gap.after}`,
    ]),
    '',
  ].join('\n');
}
