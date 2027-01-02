/** In which money a shop sells, and in which language it says so. Every screen of a till reads both from here, so the shop in rupiah and the one in dollars are one. */
import { createContext, useContext, type JSX } from 'react';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import { LARGE } from '../../../get-paid/whose.ts';
import { readDollars, typedAs } from '../../../speech/amount.ts';
import { Meant } from '../../../speech/meant.tsx';
import { useSpeech, type Plain, type Speech } from '../../../speech/speech.ts';
import { cash } from '../../columns/figure.ts';
import { fromMinor, toMinor } from '../family.tsx';
import { RupiahIn } from './rupiah-in.tsx';

/** True around the shop that is paid in dollars. */
export const InDollars = createContext(false);
export interface ShopMoney extends Speech {
  readonly usd: boolean;
  /** A sum in whole rupiah or in cents, as somebody reads it. */
  show(minor: string): string;
  /** The same with its minus. */
  signed(minor: string): string;
  /** What somebody typed. Null: it is no sum, none at all, or one that can mean two. */
  read(typed: string): string | null;
  /** An empty drawer is counted too. */
  counted(typed: string): string | null;
  /** As somebody would type it. */
  typed(minor: string): string;
  /** The most that one code takes, null where nothing is too much. Above it the buyer has to hear part of the address from the seller, and a cashier doesn't know it. */
  readonly most: string | null;
  /** What came with a code, beside the cash. */
  readonly came: string;
}
export function useShopMoney(): ShopMoney {
  const speech = useSpeech(),
    usd = useContext(InDollars),
    show = (minor: string): string => (usd ? speech.money(cash(fromMinor(minor))) : speech.rupiah(rupiah(minor))),
    read = (typed: string): string | null => {
      if (!usd) return wholeRupiah(typed);
      const one = readDollars(typed, speech.lang);
      return one.is === 'one' ? toMinor(one.amount) : null;
    };
  return {
    ...speech,
    usd,
    show,
    read,
    signed: (minor) => (minor.startsWith('-') ? '−' + show(minor.slice(1)) : show(minor)),
    counted: (typed) => ((usd ? /^0([.,]0{1,2})?$/ : /^0$/).test(typed.trim()) ? '0' : read(typed)),
    typed: (minor) => (usd ? typedAs(fromMinor(minor), speech.lang) : minor),
    most: usd ? toMinor(LARGE) : null,
    came: usd ? speech.say('Phone and card') : 'QRIS',
  };
}
type Typed = { readonly value: string; set(to: string): void; readonly busy: boolean };
/** The one field for an amount. */
export function MoneyIn({ label, value, set, busy, focus = false }: Typed & { label: Plain; focus?: boolean }): JSX.Element {
  const { usd, say, money } = useShopMoney();
  if (!usd) return <RupiahIn label={say('{what} in rupiah', { what: say(label) })} value={value} set={set} busy={busy} focus={focus} />;
  return (
    <span className="till-amount">
      <span aria-hidden>{money('$')}</span>
      <input
        aria-label={say('{what}, in dollars', { what: say(label) })}
        inputMode="decimal"
        placeholder="0"
        autoComplete="off"
        maxLength={16}
        autoFocus={focus && matchMedia('(pointer: fine)').matches}
        disabled={busy}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </span>
  );
}
/** What they typed, where it can't be taken as it stands. `none`: here nothing is a count as well. */
export function Typed({ value, set, busy, none = false }: Typed & { none?: boolean }): JSX.Element | null {
  const { usd, lang, say, read, counted } = useShopMoney();
  if (!value || (none && counted(value) === '0')) return null;
  if (usd) return <Meant of={readDollars(value, lang)} pick={set} off={busy} />;
  return read(value) ? null : <p role="alert">{say('Use whole rupiah, without cents.')}</p>;
}
/** Whether this is more than one code takes. */
export const isTooMuch = (minor: string | null, most: string | null): boolean =>
  minor !== null && most !== null && BigInt(minor) > BigInt(most);
export function TooMuch({ minor }: { minor: string | null }): JSX.Element | null {
  const { most, say, show } = useShopMoney();
  return most && isTooMuch(minor, most) ? (
    <p role="status">{say('One code takes up to {amount}. Split the bill, or take cash.', { amount: show(most) })}</p>
  ) : null;
}
