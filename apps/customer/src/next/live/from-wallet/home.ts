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
    `Recovery file for the wallet ${wallet}`,
    `Saved on ${day}`,
    // Then it is needed most, so it is given all the same.
    ...(view.late
      ? ['The newest blocks were not read yet when this was saved. An order or amount from the last hours may be missing.']
      : []),
    '',
    'Keep this file. It cancels every open order of this wallet and recovers your money, even without INTAFACED.',
    'Only your own wallet can send these transactions. This file contains no secret.',
    '',
    `Network: ${networkOf(desk) ?? 'number'} (${desk.chainId})`,
    '',
    'How: choose "Send" in your wallet. Enter the address, 0 as the amount and the long text as "data". Some wallets call it "hex data", and you',
    'may have to turn it on in the settings first. Send them one by one, in this order. Each costs a network fee.',
    ...steps.flatMap((s, i) => ['', `${i + 1}. ${s.label}`, `Address: ${s.to}`, `Data: ${s.data}`]),
    '',
    `Orders placed after ${day} are not listed, but they can't fill either once all of these are confirmed. Save this again after a new order.`,
    '',
    'If the amount has changed by then',
    `Your order account is ${view.account}. Look up its balance on a block explorer. The data is then the first text, the amount and the last text, without`,
    'spaces between them. Write the amount in the smallest units of the coin, as a hexadecimal number with leading zeros, 64 digits in all.',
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
