/** Protected money as it is now: what is in it, what a stolen everyday wallet could take today, whatever waits, and everything that can be changed about it. */
import { useState, type JSX, type ReactNode } from 'react';
import { cmp } from '../../../base/dec.ts';
import {
  closedWords,
  everydayShows,
  FROZEN_HOLDS,
  FROZEN_WORKS,
  frozenReach,
  limited,
  limitOf,
  protectedWords,
  paysDaily,
  restsWords,
  running,
  stopsWith,
  endsClaim,
  toStop,
} from '../../../base/protected-said.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Offer, ProtectedOrder, Someone, WaitingDeed } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { many } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { activeWords, atLeast, canAgree, friendsWords, linkHelp, linkTo, long, proposed, soonerWords, soonest, twoAlone } from './ends.ts';
import { Copy } from './copy.tsx';
import { helpedNow } from './helping.tsx';
import { Active, Older } from './older.tsx';
import { Order } from './order.tsx';
import { FindKey, MainKey, TakeBack, TakeOver } from './main-key.tsx';
import { TellOfIt } from './reach.tsx';
import { NotMine, Unwarned } from './unwarned.tsx';
import { CantSend, Chips, Friends, NotCovered, NotYet, Square } from './protect.tsx';
import { at, claimAgainst, Letters, sum } from './rescue.tsx';
import { Allowances, allowanceWords, endOf, LASTS } from './allow.tsx';
import { calledOf, dayOf, deedWords, named, short } from './said.ts';
import { SendIn } from './send-in.tsx';
import { alarmed, comesHere, friendsBring, isEmpty, requestFor, useUnread, Which, type Picked } from './which.tsx';

type Go = (act: Act) => void;
/** Where nothing here can stop it: what can, and where that is. */
function whoStops({ key, next, stand }: Account): string {
  const wallet = key === 'wallet, closed',
    open = wallet ? 'Open it here first.' : 'Connect it below if it is on this device. If not, open this page on the device that holds it.';
  if (next?.by === 'guardians' && next.yours) return 'If you asked them, don’t stop it. Continue on the phone with your new key.';
  return next?.overrules
    ? `Your ${wallet ? 'wallet' : 'main key'} alone can’t stop it. ${stand === 1 ? 'One friend' : `${stand} friends`} must also sign for you. ${open}`
    : `Your ${wallet ? 'wallet' : 'main key'} can stop it. ${open}`;
}
/** This browser knows no main key of theirs. It forgets it with every sign-out, a freeze signs out, and the device still holds it. */
const unknownKey = ({ key }: Account): boolean => key === null || key === 'other';
/** Then the way to it stands beside what it stops, and not below everything that a freeze has to say. */
const findsInWarning = (account: Account): boolean => alarmed(account) && unknownKey(account) && !account.next?.yours;
/** How what waits comes sooner, and who made it so. */
function Sooner({ account, one }: { account: Account; one: WaitingDeed }): JSX.Element | null {
  const waits = useKnown(usePlug().protected?.offer)?.waits,
    from = waits ? soonest(account, one, waits) : null;
  if (one.agreed) return <p>{named(one.agreed)} agreed to it, so it can be confirmed sooner.</p>;
  if (from === null) return null;
  return (
    <>
      <p>In a hurry? Call a friend of this account. If they agree, you can confirm it from {at(from)}.</p>
      <Copy of={linkHelp(account.address)}>Copy link for a friend</Copy>
    </>
  );
}
/** Whatever is on its way and can still be stopped. It stands above everything else, and Stop is as wide as the page. */
export function Warnings({ account, phone, go }: { account: Account; phone: boolean; go?: Go }): JSX.Element | null {
  const { next, waiting, heir } = account,
    ask = requestFor(useKnown(usePlug().protected?.mine), account),
    asked = useKnown(ask ? usePlug().protected?.asked(ask) : undefined) ?? null,
    [busy, setBusy] = useState(false),
    [said, say] = useState<string | null>(null),
    part = usePlug().protected,
    cantSend = useKnown(part?.offer)?.onlySigns === true,
    onlySigns = cantSend && account.key === 'wallet',
    owns = account.key === 'wallet' ? 'wallet' : 'main key',
    canStop = account.key === 'main' || (account.key === 'wallet' && !onlySigns),
    /** The everyday wallet says that they are there, and ends the heir's claim with it. It stops nothing else here. */
    saysHere = !canStop && !!heir?.opens && account.everydayHere && !cantSend && everydayShows(account);
  if (!alarmed(account)) return null;
  const standing = next?.overrules && canStop;
  return (
    <div className="k-warn" role="alert">
      {next ? (
        <p>
          <b>
            {next.by === 'main key'
              ? 'Your account can move to another main key now'
              : next.yours
                ? 'Your friends signed for your new key'
                : 'Your friends signed for someone else’s key'}
          </b>
          {next.by === 'guardians'
            ? `It would move to ${short(next.key)}${next.yours ? '' : ', a key we don’t know as yours'}. ${restsWords(account, at) ?? ''}`
            : `${short(next.key)} can take it over until ${at(next.until)}. Not you? Stop it.`}
        </p>
      ) : null}
      {heir?.opens ? (
        <p>
          <b>{named(heir.who)} claimed your account</b>
          They can take it from {at(heir.opens)}, unless you stop it before then.
        </p>
      ) : null}
      {saysHere ? (
        <Order
          order={{ do: 'alive', account: account.address }}
          look="End the heir’s claim"
          hold="Hold to end the heir’s claim"
          phone={phone}
          red
        />
      ) : null}
      {waiting.map((one) => (
        <div key={one.id}>
          <p>
            <b>{deedWords(one.deed)}</b>
            {account.now < one.from
              ? `Requested by your ${owns}. You can confirm it from ${at(one.from)}. Not you? Stop it.`
              : `Requested by your ${owns}. You can confirm it until ${at(one.until)}. Not you? Stop it.`}
          </p>
          <Sooner account={account} one={one} />
          {canStop && account.restsUntil === null && account.now >= one.from ? (
            <Order
              order={{ do: 'finish', account: account.address, id: one.id }}
              look={one.deed.what === 'pay' ? 'Confirm withdrawal' : 'Confirm change'}
              hold="Hold to confirm"
              phone={phone}
              quiet
            />
          ) : null}
        </div>
      ))}
      {saysHere && !next && waiting.length === 0 ? null : !canStop ? (
        <>
          {onlySigns ? <CantSend /> : <p>{whoStops(account)}</p>}
          {findsInWarning(account) ? <FindKey account={account} /> : null}
          {go && claimAgainst(account) ? (
            <Press press={() => go({ do: 'key taken', id: account.address })}>I don’t have that key. Ask my friends to stop it</Press>
          ) : null}
        </>
      ) : standing && (asked?.signed.length ?? 0) < account.stand ? (
        <>
          <p>
            Enough friends signed that your key alone can’t stop it. {account.stand === 1 ? 'One friend' : `${account.stand} friends`} must
            also sign for you. {asked ? `${asked.signed.length} signed so far.` : ''}
          </p>
          {asked && ask ? (
            <>
              <Letters of={asked.letters} />
              <Press
                press={() =>
                  void navigator.clipboard.writeText(linkTo(ask)).then(() => say('Link copied. Send it to your friends and call them.'))
                }
              >
                Copy link for friends
              </Press>
            </>
          ) : (
            <Press
              off={busy}
              press={() => {
                setBusy(true);
                void part!
                  .ask(account.address, 'lost')
                  .catch(() => ({ refused: 'next.no_answer', words: 'No response yet. Press again.' }))
                  .then((out) => {
                    setBusy(false);
                    if ('refused' in out) say(out.words);
                  });
              }}
            >
              Ask friends to sign for me
            </Press>
          )}
          {said ? <p>{said}</p> : null}
        </>
      ) : (
        <Order
          order={{ do: heir?.opens && !next && waiting.length === 0 ? 'alive' : 'stop', account: account.address }}
          look="Stop it"
          hold="Hold to stop it"
          phone={phone}
          red
        />
      )}
    </div>
  );
}
/** Somebody who was never told can’t help, and an address that was typed wrong shows on no other day than this one. */
const Tell = ({ account, who }: { account: Account; who: string }): JSX.Element => (
  <>
    <p className="y-lead">
      Send {who} this link now. It shows them whether you named the right wallet, and saves your address in case you lose this phone.
    </p>
    <Copy of={linkHelp(account.address)}>Copy link</Copy>
  </>
);
/** What the easiest theft gets. With one of their wallets as its owner, as after an inheritance, that is all of it, and no everyday wallet stands before it. */
export const riskOf = (account: Account, offer: Offer | null): string =>
  account.key === 'wallet' || account.key === 'wallet, closed'
    ? `Anyone with ${account.key === 'wallet' ? 'the wallet open here' : 'the wallet that owns it'} can withdraw ${sum(account.byMainKey.aDay)} a day, and everything ${offer ? `after ${long(offer.waits.slow)}${offer.waits.agreed !== undefined && canAgree(account).length ? `, or ${long(offer.waits.agreed)} if a friend agrees` : ''}` : 'later'}`
    : !paysDaily(account)
      ? account.allowances === null || running(account).length > 0
        ? 'Your main key can take something out of it, and so can whoever has an allowance'
        : 'Only your main key can take something out of it'
      : `A stolen everyday wallet could take ${sum(account.canTake)} today`;
/** The first thing they see of it, in the account beside how they get in. */
export function State({ go }: { go: Go }): JSX.Element | null {
  const part = usePlug().protected,
    here = useKnown(part?.here),
    accounts = useKnown(part?.accounts) ?? [],
    unread = useUnread(),
    offer = useKnown(part?.offer) ?? null,
    helps = useKnown(part?.helps) ?? [],
    worried = helps.find((one) => helpedNow(one).worry);
  if (here !== true) return null;
  const people = helps.length ? (
    <button type="button" className={`press quiet k-door${worried ? ' alarm' : ''}`} onClick={() => go({ do: 'helped' })}>
      <Mark of={worried ? 'alarm' : 'person'} />
      <span>
        {helps.some((one) => one.guardian || one.heir)
          ? `People you help${helps.some((one) => one.may.length) ? ', and your allowance' : ''}`
          : helps.some((one) => one.may.length)
            ? 'Your allowance'
            : 'Accounts on your list'}
        <small>
          {worried
            ? helpedNow(worried).head
            : helps.map(({ who, may }) => `${named(who)}${may[0] ? `: ${many(may[0].left)} ${may[0].asset} left today` : ''}`).join(', ')}
        </small>
      </span>
    </button>
  ) : null;
  if (unread)
    return (
      <>
        <p className="y-say" role="status">
          {unread}
        </p>
        {people}
      </>
    );
  if (!accounts.length)
    return (
      <>
        <button type="button" className="press quiet k-door" onClick={() => go({ do: 'protect' })}>
          <Mark of="alarm" />
          <span>
            Protect your money
            <small>
              {offer?.onlySigns
                ? 'Not available for the wallet open here yet'
                : 'Right now anyone with your wallet’s key can withdraw everything at once'}
            </small>
          </span>
        </button>
        {people}
      </>
    );
  return (
    <>
      {accounts.map((account) => {
        const alarm = alarmed(account);
        return (
          <button
            key={account.address}
            type="button"
            className={`press quiet k-door${alarm ? ' alarm' : ''}`}
            onClick={() => go({ do: 'kept money', id: account.address })}
          >
            <Mark of={alarm ? 'alarm' : 'lock'} />
            <span>
              {accounts.length > 1 ? `${calledOf(account)}: ` : ''}
              {alarm
                ? 'Pending request. Review it now'
                : comesHere(account)
                  ? 'Ready to move to this device'
                  : friendsBring(account) && account.now >= account.next!.from
                    ? 'Ready for the main key on this device to take over'
                    : protectedWords(account, sum)}
              <small>
                {account.restsUntil !== null
                  ? 'Withdrawals are blocked right now'
                  : isEmpty(account)
                    ? 'Only what you deposit is protected'
                    : riskOf(account, offer)}
              </small>
            </span>
          </button>
        );
      })}
      {people}
    </>
  );
}

/** While they have frozen everything: what that does here, and what it can't. */
function Frozen({ account }: { account: Account }): JSX.Element | null {
  const { person } = usePlug(),
    held = useKnown(person?.wallets)?.made?.opens === 'sign-in';
  if (useKnown(person?.standing)?.is !== 'frozen') return null;
  return (
    <div className="y-say" role="status">
      <p>
        {FROZEN_HOLDS} {FROZEN_WORKS}
      </p>
      {/* Once it is stopped there too, only the main key can take something out, and the line under the sum says that. */}
      {toStop(account) ? <p>{frozenReach(held)}</p> : null}
    </div>
  );
}

const PARTS = ['Deposit', 'Withdraw', 'Daily limit', 'Friends', 'Heir', 'Everyday wallet', 'Allowances', 'Main key'] as const;
export function Kept({ picked, phone, go }: { picked: Picked; phone: boolean; go: Go }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    { account } = picked,
    fuel = useKnown(part?.fuel) ?? null,
    [open, setOpen] = useState<(typeof PARTS)[number] | null>(null);
  if (!offer || !account)
    return (
      <div className="k-set">
        <Which {...picked} />
        <p className="y-say">{picked.unread ?? 'The account from your link isn’t in your list right now. Choose an account.'}</p>
        <FindKey account={null} />
      </div>
    );
  const signs = account.key === 'main' || account.key === 'wallet',
    more: Readonly<Record<(typeof PARTS)[number], ReactNode>> = {
      Deposit: null,
      Withdraw: account.coins.map((one) => `${one.holds === null ? 'unknown' : many(one.holds)} ${one.asset}`).join(', '),
      'Daily limit':
        account.restsUntil !== null
          ? 'withdrawals blocked'
          : `${sum(account.coins.find((one) => one.asset === offer.dollar)?.left ?? account.canTake)} left today`,
      Friends: account.guardians.length ? `${account.need} of ${account.guardians.length} if you lose your key` : 'none, no recovery',
      Heir: account.heir ? named(account.heir.who) : 'none',
      'Everyday wallet': account.everyday
        ? account.everydayUntil !== undefined && account.everydayUntil <= account.now
          ? `ended on ${dayOf(account.everydayUntil)}`
          : short(account.everyday)
        : 'none',
      Allowances: allowanceWords(account),
      'Main key':
        account.key === 'main'
          ? 'on this device'
          : account.key === 'wallet'
            ? 'the wallet open here'
            : account.key === 'wallet, closed'
              ? 'one of your wallets'
              : account.key === 'next'
                ? 'new key, on this device'
                : 'not connected',
    };
  return (
    <div className="k-set" key={account.address}>
      <Which {...picked} />
      <Warnings account={account} phone={phone} go={go} />
      <Frozen account={account} />
      <Unwarned account={account} />
      <Older account={account} offer={offer} />
      {everydayShows(account) ? null : <Active account={account} phone={phone} />}
      <TellOfIt account={account} />
      {unknownKey(account) && !findsInWarning(account) ? <FindKey account={account} /> : null}
      <TakeOver account={account} phone={phone} />
      <TakeBack account={account} go={go} />
      <div className="k-now">
        <h1>{account.inside === null ? 'Balance can’t be read in full' : `${account.whole ? '' : 'At least '}${sum(account.inside)}`}</h1>
        {account.whole ? null : <p>Some of this account’s data couldn’t be read. A coin or a pending request may be missing here.</p>}
        <p>
          {account.restsUntil !== null
            ? // a claim that stands is told right above, with both of its times
              account.next && alarmed(account)
              ? 'Withdrawals are blocked right now.'
              : restsWords(account, at)
            : isEmpty(account)
              ? 'No balance yet. Only what you deposit is protected.'
              : `${riskOf(account, offer)}.`}
        </p>
      </div>
      {account.key === 'main' && fuel?.low ? (
        <p className="y-wrong">
          Your main key has {atLeast(fuel.has)} {fuel.asset} for network fees. That may be too little to stop a request in an emergency.{' '}
          {offer.onlySigns
            ? `Your wallet can’t top it up${offer.walletFill ? ' from here' : ` yet. Send some ${fuel.asset} to ${account.owner} from another wallet`}.`
            : 'It is topped up with the next action it signs while your everyday wallet is open here.'}
        </p>
      ) : null}
      <div className="k-list">
        {PARTS.map((one) => (
          <div key={one}>
            <button type="button" className="y-row" aria-expanded={open === one} onClick={() => setOpen(open === one ? null : one)}>
              <span className="name">{one}</span>
              <span className="end">{more[one]}</span>
            </button>
            {open === one ? (
              <div className="k-in">
                {one === 'Main key' && !friendsBring(account) ? (
                  <MainKey account={account} phone={phone} />
                ) : one === 'Allowances' ? (
                  <Allowances
                    account={account}
                    offer={offer}
                    phone={phone}
                    signs={signs && !(offer.onlySigns && account.key === 'wallet')}
                  />
                ) : one !== 'Deposit' && !(one === 'Withdraw' && account.everydayHere) && !signs ? (
                  <p className="y-say">
                    {account.key === 'wallet, closed'
                      ? 'The wallet that owns this account must sign. Open it here first.'
                      : account.key === 'next'
                        ? 'The main key on this device can sign this once it has taken over the account.'
                        : 'Your main key must sign. Connect it above if it is on this device. If not, open this page on the device that holds it.'}
                  </p>
                ) : one !== 'Deposit' && offer.onlySigns && (account.key === 'wallet' || (one === 'Withdraw' && account.key !== 'main')) ? (
                  <CantSend />
                ) : (
                  <Change what={one} account={account} offer={offer} phone={phone} />
                )}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {toStop(account) && stopsWith(account, offer.onlySigns === true) ? (
        <div className="k-takes">
          <Order
            order={{ do: 'stop all', account: account.address }}
            look="Stop everything"
            hold="Hold to stop everything"
            phone={phone}
            red
            quiet
          />
          <p className="y-say">
            Ends the everyday wallet, all allowances and all pending requests on the network itself. Only{' '}
            {account.key === 'wallet' ? 'the wallet that owns it' : 'your main key'} can name a wallet again.
            {endsClaim(account)
              ? ' It also ends your friends’ claim. If you asked them for it, don’t use this: withdrawals are already blocked.'
              : ''}
          </p>
        </div>
      ) : null}
      <div className="y-doors">
        <button type="button" className="press quiet" onClick={() => go({ do: 'key lost', id: account.address })}>
          <Mark of="key" />
          <span>I lost my main key</span>
        </button>
        <button type="button" className="press quiet" onClick={() => go({ do: 'key taken', id: account.address })}>
          <Mark of="alarm" />
          <span>Somebody else has my main key</span>
        </button>
      </div>
      <NotMine account={account} />
      {account.key === null || account.key === 'other' ? null : (
        <>
          <p className="y-say">Another account missing here? Connect its main key.</p>
          <FindKey account={null} small another />
        </>
      )}
      {phone ? <NotCovered waits={offer?.waits} account={account} /> : null}
    </div>
  );
}
const NO_END = 0;
/** The wallet that pays every day. With an end it is over by itself one day, also when everybody has forgotten it. */
function Everyday({ account, offer, phone }: { account: Account; offer: Offer; phone: boolean }): JSX.Element {
  const [other, setOther] = useState(''),
    [lasts, last] = useState<number>(90),
    of = { account: account.address },
    // Terms are of one coin. Where another one has a limit too, an end would take that away without a word.
    alone = offer.dollar !== null && account.coins.every((one) => one.asset === offer.dollar || cmp(one.aDay, '0') === 0),
    until = endOf(account.now, lasts),
    ends = alone && lasts !== NO_END && offer.dollar !== null ? { ends: { asset: offer.dollar, until } } : {},
    theirs = account.key === 'wallet' ? other : (offer.everyday ?? ''),
    same_ = theirs !== '' && theirs.toLowerCase() === account.everyday?.toLowerCase(),
    over = account.everydayUntil !== undefined && account.everydayUntil <= account.now;
  return (
    <>
      {account.everyday ? (
        <>
          <p className="y-lead">
            {over
              ? `Ended on ${dayOf(account.everydayUntil!)}, so it can’t withdraw. ${alone ? 'Set a new end date below' : 'Use it with no end date'}, or switch it off.`
              : `${account.everydayUntil === undefined ? 'No end date.' : `Can withdraw until ${dayOf(account.everydayUntil)}.`} Stolen? Switch it off. It can’t withdraw again until your main key names it.`}
          </p>
          <Order order={{ do: 'everyday', ...of, wallet: null }} look="Switch it off" hold="Hold to switch it off" phone={phone} red />
        </>
      ) : (
        <p className="y-lead">
          No everyday wallet. {account.key === 'wallet' || offer.everyday ? 'Name one here' : 'Open the one you want to name here'}. Never
          use one that was stolen or is still on a lost phone.
        </p>
      )}
      {account.key === 'wallet' ? (
        <input
          className="k-field"
          value={other}
          onChange={(e) => setOther(e.target.value.trim())}
          placeholder="Another of your wallets, 0x…"
          aria-label="Address of another of your wallets"
          spellCheck={false}
        />
      ) : null}
      {account.key !== 'wallet' && !offer.everyday ? null : account.key !== 'wallet' && offer.notYet ? (
        same_ ? null : (
          <NotYet why={offer.notYet} />
        )
      ) : (
        <>
          {alone ? (
            <>
              <Chips<number>
                all={[...LASTS.slice(1), NO_END]}
                on={lasts}
                set={last}
                say={(days) => (days === NO_END ? 'No end' : days === 365 ? '1 year' : `${days} days`)}
                label="How long it withdraws"
              />
              <p className="y-say">
                {lasts === NO_END ? 'Can withdraw until you switch it off.' : `Can withdraw until ${dayOf(until)}. Then name it again.`}
              </p>
            </>
          ) : null}
          <Order
            order={{ do: 'everyday', ...of, wallet: theirs, ...ends }}
            look={
              account.key === 'wallet' ? 'Use this one' : !same_ ? `Use ${short(theirs)}` : alone ? 'Set end date' : 'Use with no end date'
            }
            hold={!same_ ? 'Hold to use this one' : alone ? 'Hold to set end date' : 'Hold to use with no end date'}
            phone={phone}
            quiet
            off={!theirs || (same_ && !alone && account.everydayUntil === undefined)}
          />
        </>
      )}
    </>
  );
}
function Change({
  what,
  account,
  offer,
  phone,
}: {
  what: (typeof PARTS)[number];
  account: Account;
  offer: Offer;
  phone: boolean;
}): JSX.Element {
  const dollar = account.coins.find((one) => one.asset === offer.dollar)?.asset ?? account.coins[0]?.asset ?? '',
    [picked, setAsset] = useState(dollar),
    [amount, setAmount] = useState<Dec>(''),
    [other, setOther] = useState(''),
    [people, setPeople] = useState(account.guardians),
    [heir, setHeir] = useState<readonly Someone[]>(account.heir ? [account.heir.who] : []),
    /** Whatever is in there can be withdrawn. A daily limit has one coin: the one that has it, or else the dollar. Two only where an older account has them. */
    set = limited(account),
    choose =
      what === 'Daily limit' ? account.coins.filter((one) => (set.length ? set.includes(one.asset) : one.asset === dollar)) : account.coins,
    coin = choose.find((one) => one.asset === picked) ?? choose[0],
    asset = coin?.asset ?? picked,
    of = { account: account.address },
    isDollar = coin?.dollar === true || asset === offer.dollar,
    much = useAmount(amount, setAmount, { counts: isDollar ? 'dollars' : { most: coin?.holds }, unit: asset }),
    typed = /^\d{1,18}(\.\d{1,18})?$/.test(amount) && !/^0+(\.0+)?$/.test(amount);
  if (what === 'Deposit')
    return (
      <>
        <SendIn account={account} offer={offer} phone={phone} />
        {/* Where one press fills a wallet the network is ours, and nothing that somebody sends from outside ever arrives there. */}
        {closedWords(account) === null && !offer.notYet && !offer.walletFill ? (
          <>
            <p className="y-lead">Or send to this address from any wallet, on {account.network} only.</p>
            {phone ? null : <Square of={account.address} label="The address as a code" />}
            <p className="k-address">{account.address}</p>
            <Press quiet press={() => void navigator.clipboard.writeText(account.address)}>
              Copy the address
            </Press>
          </>
        ) : null}
      </>
    );
  if (what === 'Everyday wallet') return <Everyday account={account} offer={offer} phone={phone} />;
  if (what === 'Friends') {
    const { need, overrule } = proposed(people.length),
      order: ProtectedOrder = people.length
        ? { do: 'guardians', ...of, guardians: people, need, overrule }
        : { do: 'guardians', ...of, guardians: [], need: 0, overrule: 0 };
    return (
      <>
        {account.guardians.length ? <Tell account={account} who="each of them" /> : null}
        {people.length < 3 ? null : (
          <p className="y-say">
            {friendsWords(people.length)} {twoAlone(need, offer.waits)}
          </p>
        )}
        <Friends all={people} set={setPeople} />
        <Order order={order} hold="Hold to request change" phone={phone} off={people.length > 0 && people.length < 3} />
      </>
    );
  }
  if (what === 'Heir')
    return (
      <>
        {account.heir ? <Tell account={account} who="your heir" /> : null}
        {everydayShows(account) ? <Active account={account} phone={phone} /> : null}
        <Friends all={heir} set={setHeir} most={1} />
        {offer.waits.key === undefined ? null : <p className="y-say">{activeWords(offer.waits.key)}</p>}
        <Order
          order={{ do: 'heir', ...of, heir: heir[0] ?? null, silence: heir[0] ? offer.waits.silence : 0 }}
          hold="Hold to request change"
          phone={phone}
        />
      </>
    );
  const signs = account.key === 'main' || account.key === 'wallet',
    pays = what === 'Withdraw',
    /** Whoever inherited it owns it with the wallet that is open here, and may have named no other yet. */
    known = account.everyday ?? (account.key === 'wallet' && offer.everydayHere ? offer.everyday : null),
    // Without one they say where it goes. The wallet that is open here is never filled in: it can be the one that was stolen.
    asks = pays && known === null,
    to = known ?? (/^0x[0-9a-f]{40}$/i.test(other) ? other : null),
    /** While nothing leaves at all the engine has the true reason, and it isn't the limit. */
    tooMuch = pays && typed && coin !== undefined && account.restsUntil === null && cmp(amount, coin.left) > 0,
    /** It is named, and pays nothing of this coin: its time is over, or its terms are for another one. */
    over = pays && account.everyday !== null && !paysDaily(account, asset),
    /** At once the everyday wallet alone pays, where there is one. Elsewhere the main key asks for it. */
    asked = pays && signs && (tooMuch || over || (account.everyday !== null && (!account.everydayHere || offer.onlySigns === true))),
    /** Nobody here can ask for more than the everyday wallet may pay today. */
    shut = (tooMuch || over) && !signs,
    higher = !pays && typed && coin !== undefined && cmp(amount, coin.aDay) > 0,
    after = long(offer.waits.slow),
    /** Only of what has to wait, or would. */
    sooner = shut || (!pays && !higher) ? '' : soonerWords(account, offer.waits),
    order: ProtectedOrder = pays
      ? { do: 'pay', ...of, asset, amount, to: to ?? '', ...(asked ? { slowly: true as const } : {}) }
      : { do: 'limit', ...of, asset, ...limitOf(typed ? coin : undefined, amount) };
  return (
    <>
      {choose.length > 1 ? (
        <select className="k-field" value={asset} onChange={(e) => setAsset(e.target.value)} aria-label="Which coin">
          {choose.map((one) => (
            <option key={one.asset}>{one.asset}</option>
          ))}
        </select>
      ) : null}
      <input
        className="k-field"
        {...much.field}
        placeholder={
          over
            ? `Amount in ${asset}`
            : pays
              ? `Amount, ${coin?.left ?? 'unknown'} left today`
              : `New daily limit, now ${coin?.aDay ?? 'unknown'}`
        }
        aria-label={pays ? 'Amount' : 'New daily limit'}
      />
      {much.which}
      {asks ? (
        <input
          className="k-field"
          value={other}
          onChange={(e) => setOther(e.target.value.trim())}
          placeholder="Your receiving wallet, 0x…"
          aria-label="Address of the receiving wallet"
          spellCheck={false}
        />
      ) : null}
      {/* What it is stands before the press, and the limit before anything else. */}
      <p className={shut ? 'y-wrong' : 'y-say'}>
        {over ? (
          <b>
            {account.everydayUntil !== undefined && account.everydayUntil <= account.now
              ? `Your everyday wallet’s access ended on ${dayOf(account.everydayUntil)}. `
              : `Your everyday wallet can’t withdraw ${asset}. `}
          </b>
        ) : tooMuch ? (
          <b>{coin?.aDay === '0' ? `${asset} has no daily limit. ` : 'Above today’s limit. '}</b>
        ) : null}
        {pays
          ? shut
            ? `Your main key must request it.${unknownKey(account) ? ' Connect it above, or open this page on the device that holds it.' : ''}`
            : asked
              ? `${tooMuch || over ? '' : account.everydayHere ? 'Your everyday wallet can’t send this yet. ' : 'Your everyday wallet isn’t open here. '}Your main key requests it. Available in ${after}, then you confirm it here.`
              : `${asks ? 'No everyday wallet is named. Enter the receiving wallet, never one that was stolen.' : `To your ${account.everyday ? 'everyday wallet' : 'wallet open here'}.`} Above today’s limit: needs ${account.key === 'wallet' ? '' : 'your main key and '}${after}.`
          : `A lower limit applies immediately, a higher one after ${after}, so you have time to stop a thief.`}
      </p>
      {sooner ? <p className="y-say">{sooner}</p> : null}
      <Order
        order={order}
        hold={pays ? (asked ? 'Hold to request withdrawal' : 'Hold to withdraw') : higher ? 'Hold to request limit' : 'Hold to set limit'}
        phone={phone}
        done={() => pays && setAmount('')}
        off={pays ? !typed || !to || shut : !typed && amount !== '0'}
      />
    </>
  );
}
