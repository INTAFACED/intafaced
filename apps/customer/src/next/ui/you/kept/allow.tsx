/** Allowances: what a person or an app may take by itself, as its giver sees and sets it, and as whoever has one takes it. */
import { useState, type JSX } from 'react';
import { mul } from '../../../base/dec.ts';
import { running } from '../../../base/protected-said.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Allowance, Helped, Offer, Someone } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { many } from '../../columns/figure.ts';
import { Copy } from './copy.tsx';
import { limitOf, linkHelp } from './ends.ts';
import { Order } from './order.tsx';
import { Chips, Friends } from './protect.tsx';
import { at, sum } from './rescue.tsx';
import { dayOf, named, same, short } from './said.ts';

export const LASTS = [7, 30, 90, 365] as const;
const IS_AMOUNT = /^\d{1,15}(\.\d{1,6})?$/;
const isAmount = (text: string): boolean => IS_AMOUNT.test(text) && /[1-9]/.test(text);
/** The last second of that day here, so that the day somebody reads is the day it lasts out. */
export const endOf = (now: number, days: number): number => {
  const day = new Date(now + days * 86_400_000);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59).getTime();
};
const much = (amount: Dec, { asset }: Pick<Allowance, 'asset'>): string => `${many(amount)} ${asset}`;
/** In the list of what is set: how many, and until when the first one lasts. */
export function allowanceWords(account: Account): string {
  if (account.allowances === null) return 'can’t be read right now';
  const all = running(account);
  return all.length === 0 ? 'none' : all.length === 1 ? `${named(all[0]!.who)}, ${much(all[0]!.aDay, all[0]!)} a day` : `${all.length}`;
}
const terms = (one: Allowance): string =>
  `${much(one.aDay, one)} a day, ${much(one.total, one)} left in total, until ${dayOf(one.until)}. ${one.only.length ? `Only to ${one.only.map(named).join(', ')}.` : 'To any address.'}`;

export function Allowances({
  account,
  offer,
  phone,
  signs,
}: {
  account: Account;
  offer: Offer;
  phone: boolean;
  /** Its owner's key or wallet is here. */ signs: boolean;
}): JSX.Element {
  const limit = limitOf(account, offer),
    [giving, give] = useState(false);
  if (account.allowances === null) return <p className="y-say">The allowances can’t be read right now.</p>;
  const all = account.allowances;
  return (
    <>
      <p className="y-lead">
        A person or an app can withdraw up to the limit you set, without asking. All allowances and your everyday wallet together withdraw
        at most {sum(limit)} a day.
      </p>
      {all.map((one) => (
        <div className="k-part k-takes" key={`${one.who.address} ${one.asset}`}>
          <h3>
            {named(one.who)} <small>{one.until <= account.now ? 'over' : one.who.name ? short(one.who.address) : ''}</small>
          </h3>
          <p className="y-say">{terms(one)}</p>
          {one.until > account.now ? <Copy of={linkHelp(account.address)}>Copy link</Copy> : null}
          {signs ? (
            <Order
              order={{ do: 'end allowance', account: account.address, who: one.who, asset: one.asset }}
              look="End it"
              hold="Hold to end it"
              phone={phone}
              red
              quiet
            />
          ) : null}
        </div>
      ))}
      {!signs ? (
        <p className="y-say">
          Your main key sets and ends allowances. “Stop everything” below ends all of them, also from your everyday wallet.
        </p>
      ) : offer.dollar === null ? (
        <p className="y-say">No supported dollar coin on this network, so no allowance in dollars.</p>
      ) : giving || all.length === 0 ? (
        <Give account={account} asset={offer.dollar} limit={limit} phone={phone} done={() => give(false)} />
      ) : (
        <button type="button" className="press quiet" onClick={() => give(true)}>
          Add allowance
        </button>
      )}
    </>
  );
}
function Give({
  account,
  asset,
  limit,
  phone,
  done,
}: {
  account: Account;
  asset: string;
  limit: Dec | null;
  phone: boolean;
  done(): void;
}): JSX.Element {
  const [who, setWho] = useState<readonly Someone[]>([]),
    [aDay, setDay] = useState(''),
    [inAll, setAll] = useState(''),
    [lasts, last] = useState<(typeof LASTS)[number]>(30),
    [only, setOnly] = useState<readonly Someone[]>([]),
    /** What its days come to, where nobody says less. Today counts as one. */
    most = isAmount(aDay) ? mul(aDay, String(lasts + 1), 'ceil') : null,
    until = endOf(account.now, lasts),
    there = who[0] && account.allowances?.some((one) => one.asset === asset && same(one.who.address, who[0]!.address));
  return (
    <div className="k-part">
      <h3>
        New allowance <small>in {asset} only</small>
      </h3>
      <Friends all={who} set={setWho} most={1} who="Recipient" />
      <input
        className="k-field"
        inputMode="decimal"
        value={aDay}
        onChange={(e) => setDay(e.target.value.trim())}
        placeholder={`${asset} a day`}
        aria-label={`Daily limit, in ${asset}`}
      />
      <input
        className="k-field"
        inputMode="decimal"
        value={inAll}
        onChange={(e) => setAll(e.target.value.trim())}
        placeholder={`${asset} in total${most ? `, otherwise ${many(most)}` : ', optional'}`}
        aria-label={`Total limit, in ${asset}`}
      />
      <Chips<(typeof LASTS)[number]>
        all={LASTS}
        on={lasts}
        set={last}
        say={(days) => (days === 365 ? '1 year' : `${days} days`)}
        label="How long it lasts"
      />
      <p className="y-say">Ends on {dayOf(until)}.</p>
      <h3>
        Only to <small>optional. A shop or any address. Blank: anyone</small>
      </h3>
      <Friends all={only} set={setOnly} most={5} who="Allowed payees" />
      {there ? <p className="y-say">This replaces their current allowance.</p> : null}
      <Order
        order={{
          do: 'allow',
          account: account.address,
          who: who[0] ?? { address: '', name: null },
          asset,
          aDay,
          total: inAll || (most ?? ''),
          until,
          only,
        }}
        hold="Hold to set allowance"
        phone={phone}
        off={!who[0] || most === null || (inAll !== '' && !isAmount(inAll))}
        done={done}
      />
      <p className="y-say">No further approval needed. Your daily limit of {sum(limit)} also applies.</p>
    </div>
  );
}

/** The other side: somebody takes what they were allowed, to their own wallet, or to one of the addresses that are named. */
export function Draw({ of: { account, may }, phone }: { of: Helped; phone: boolean }): JSX.Element {
  const wallet = useKnown(usePlug().protected?.offer)?.everyday ?? null;
  return (
    <>
      {may.map((one) => (
        <One key={`${one.who.address} ${one.asset}`} one={one} account={account} wallet={wallet} phone={phone} />
      ))}
    </>
  );
}
function One({ one, account, wallet, phone }: { one: Allowance; account: Account; wallet: string | null; phone: boolean }): JSX.Element {
  const [amount, setAmount] = useState(''),
    [picked, pick] = useState<string | null>(null),
    to = one.only.length ? (one.only.find(({ address }) => address === picked) ?? one.only[0]!).address : wallet;
  // Why is its owner's business. It can be somebody who claims the account, and a friend who takes from it isn't told that.
  if (account.restsUntil !== null)
    return <p className="y-say">Withdrawals from this account are blocked right now. Ask the person who gave you the allowance.</p>;
  // With its hour: the day ends where its giver is, which can be elsewhere.
  if (one.until <= account.now) return <p className="y-say">Your allowance ended on {at(one.until)}.</p>;
  return (
    <div className="k-set">
      <dl className="k-what">
        <dt>Left today</dt>
        <dd>{much(one.left, one)}</dd>
        <dt>Left in total</dt>
        <dd>{much(one.total, one)}</dd>
        <dt>Ends on</dt>
        <dd>{at(one.until)}</dd>
      </dl>
      <input
        className="k-field"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.trim())}
        placeholder={`Amount in ${one.asset}`}
        aria-label={`Amount in ${one.asset}`}
      />
      {one.only.length > 1 ? (
        <select className="k-field" value={to ?? ''} onChange={(e) => pick(e.target.value)} aria-label="To whom">
          {one.only.map((x) => (
            <option key={x.address} value={x.address}>
              {named(x)}
            </option>
          ))}
        </select>
      ) : null}
      <p className="y-say">
        {to === null
          ? 'Open your wallet here first.'
          : one.only.length
            ? `To ${named(one.only.find(({ address }) => address === to)!)}. This allowance pays only ${one.only.length === 1 ? 'this address' : 'these addresses'}.`
            : `To your wallet ${short(to)}.`}
      </p>
      <Order
        order={{ do: 'draw', account: account.address, asset: one.asset, amount, to: to ?? '' }}
        hold="Hold to withdraw"
        phone={phone}
        off={!isAmount(amount) || to === null}
        done={() => setAmount('')}
      />
    </div>
  );
}
