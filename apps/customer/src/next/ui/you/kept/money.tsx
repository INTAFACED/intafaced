/** Protected money as it is now: what is in it, what a stolen everyday wallet could take today, whatever waits, and everything that can be changed about it. */
import { useState, type JSX, type ReactNode } from 'react';
import { cmp } from '../../../base/dec.ts';
import {
  closedWords,
  FROZEN_HOLDS,
  FROZEN_WORKS,
  frozenReach,
  protectedWords,
  paysDaily,
  restsWords,
  running,
  stopsWith,
  endsClaim,
  toStop,
} from '../../../base/protected-said.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Offer, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { many, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { atLeast, friendsWords, linkHelp, linkTo, long, ONE_MORE, proposed } from './ends.ts';
import { Copy } from './copy.tsx';
import { helpedNow } from './helping.tsx';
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
    open = wallet ? 'Open it here first.' : 'Connect it below if it is on this device. If not, open this on the one that holds it.';
  if (next?.by === 'guardians' && next.yours)
    return 'If you asked them, there is nothing to stop: go on with the phone that has your new key.';
  return next?.overrules
    ? `Your ${wallet ? 'wallet' : 'main key'} alone can’t stop it. Together with ${stand === 1 ? 'one friend who stands' : `${stand} friends who stand`} by you it can. ${open}`
    : `Your ${wallet ? 'wallet' : 'main key'} stops it. ${open}`;
}
/** This browser knows no main key of theirs. It forgets it with every sign-out, a freeze signs out, and the device still holds it. */
const unknownKey = ({ key }: Account): boolean => key === null || key === 'other';
/** Then the way to it stands beside what it stops, and not below everything that a freeze has to say. */
const findsInWarning = (account: Account): boolean => alarmed(account) && unknownKey(account) && !account.next?.yours;
/** Whatever is on its way and can still be stopped. It stands above everything else, and Stop is as wide as the page. */
export function Warnings({ account, phone, go }: { account: Account; phone: boolean; go?: Go }): JSX.Element | null {
  const { next, waiting, heir } = account,
    ask = requestFor(useKnown(usePlug().protected?.mine), account),
    asked = useKnown(ask ? usePlug().protected?.asked(ask) : undefined) ?? null,
    [busy, setBusy] = useState(false),
    [said, say] = useState<string | null>(null),
    part = usePlug().protected,
    onlySigns = useKnown(part?.offer)?.onlySigns === true && account.key === 'wallet',
    owns = account.key === 'wallet' ? 'wallet' : 'main key',
    canStop = account.key === 'main' || (account.key === 'wallet' && !onlySigns);
  if (!alarmed(account)) return null;
  const standing = next?.overrules && canStop;
  return (
    <div className="k-warn" role="alert">
      {next ? (
        <p>
          <b>
            {next.by === 'main key'
              ? 'Your account can go to another main key now'
              : next.yours
                ? 'Your friends named your new key'
                : 'Your friends say somebody else owns this'}
          </b>
          {next.by === 'guardians'
            ? `${short(next.key)} is to have it${next.yours ? '' : ', and it isn’t a key we know as yours'}. ${restsWords(account, at) ?? ''}`
            : `${short(next.key)} can take it over until ${at(next.until)}. If you didn’t ask for that, stop it.`}
        </p>
      ) : null}
      {heir?.opens ? (
        <p>
          <b>{named(heir.who)} asked for your account</b>
          They get it on {at(heir.opens)}, unless you show that you are there.
        </p>
      ) : null}
      {waiting.map((one) => (
        <div key={one.id}>
          <p>
            <b>{deedWords(one.deed)}</b>
            {account.now < one.from
              ? `Requested by your ${owns}. You can confirm it from ${at(one.from)}. If it wasn’t you, stop it.`
              : `Requested by your ${owns}. You can confirm it until ${at(one.until)}. If it wasn’t you, stop it.`}
          </p>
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
      {!canStop ? (
        <>
          {onlySigns ? <CantSend /> : <p>{whoStops(account)}</p>}
          {findsInWarning(account) ? <FindKey account={account} /> : null}
          {go && claimAgainst(account) ? (
            <Press press={() => go({ do: 'key taken', id: account.address })}>I don’t have that key: my friends stop it</Press>
          ) : null}
        </>
      ) : standing && (asked?.signed.length ?? 0) < account.stand ? (
        <>
          <p>
            So many of them say it that your key alone can’t stop it. Together with{' '}
            {account.stand === 1 ? 'one friend who stands' : `${account.stand} friends who stand`} by you it can.{' '}
            {asked ? `${asked.signed.length} signed so far.` : ''}
          </p>
          {asked && ask ? (
            <>
              <Letters of={asked.letters} />
              <Press
                press={() => void navigator.clipboard.writeText(linkTo(ask)).then(() => say('Copied. Send it to them and call them.'))}
              >
                Copy my link for them
              </Press>
            </>
          ) : (
            <Press
              off={busy}
              press={() => {
                setBusy(true);
                void part!
                  .ask(account.address, 'lost')
                  .catch(() => ({ refused: 'next.no_answer', words: 'No answer yet. Press again.' }))
                  .then((out) => {
                    setBusy(false);
                    if ('refused' in out) say(out.words);
                  });
              }}
            >
              Ask friends to stand by me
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
      Send {who} this link now. It tells them whether you have the right wallet, and they keep your address for the day you have lost this
      phone.
    </p>
    <Copy of={linkHelp(account.address)}>Copy the link for them</Copy>
  </>
);
/** What the easiest theft gets. With one of their wallets as its owner, as after an inheritance, that is all of it, and no everyday wallet stands before it. */
export const riskOf = (account: Account, offer: Offer | null): string =>
  account.key === 'wallet' || account.key === 'wallet, closed'
    ? `Whoever has ${account.key === 'wallet' ? 'the wallet that is open here' : 'the wallet that owns it'} can take ${sum(account.byMainKey.aDay)} a day, and all of it ${offer ? `after ${long(offer.waits.slow)}` : 'later'}`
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
                ? 'Not with the wallet that is open here yet'
                : 'Now whoever has your wallet’s key can take all of it at once'}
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
                  ? 'It can come to this device now'
                  : friendsBring(account) && account.now >= account.next!.from
                    ? 'The main key on this device can take it over now'
                    : protectedWords(account, sum)}
              <small>
                {account.restsUntil !== null
                  ? 'Nothing leaves at the moment'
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
        <p className="y-say">{picked.unread ?? 'The account you came for isn’t among yours right now. Choose the one you mean.'}</p>
        <FindKey account={null} />
      </div>
    );
  const signs = account.key === 'main' || account.key === 'wallet',
    more: Readonly<Record<(typeof PARTS)[number], ReactNode>> = {
      Deposit: null,
      Withdraw: account.coins.map((one) => `${one.holds === null ? 'unknown' : many(one.holds)} ${one.asset}`).join(', '),
      'Daily limit':
        account.restsUntil !== null
          ? 'nothing for now'
          : `${sum(account.coins.find((one) => one.asset === offer.dollar)?.left ?? account.canTake)} left today`,
      Friends: account.guardians.length
        ? `${account.need} of ${account.guardians.length} if you lose your key`
        : 'nobody can bring you back',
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
            ? 'the wallet that is open here'
            : account.key === 'wallet, closed'
              ? 'a wallet of yours'
              : account.key === 'next'
                ? 'the new one, on this device'
                : 'not connected',
    };
  return (
    <div className="k-set" key={account.address}>
      <Which {...picked} />
      <Warnings account={account} phone={phone} go={go} />
      <Frozen account={account} />
      <Unwarned account={account} />
      <TellOfIt account={account} />
      {unknownKey(account) && !findsInWarning(account) ? <FindKey account={account} /> : null}
      <TakeOver account={account} phone={phone} />
      <TakeBack account={account} go={go} />
      <div className="k-now">
        <h1>{account.inside === null ? 'Not all of it can be read' : `${account.whole ? '' : 'At least '}${sum(account.inside)}`}</h1>
        {account.whole ? null : (
          <p>Not everything about this account could be read, so a coin or something that waits can be missing here.</p>
        )}
        <p>
          {account.restsUntil !== null
            ? // a claim that stands is told right above, with both of its times
              account.next && alarmed(account)
              ? 'Nothing leaves at the moment.'
              : restsWords(account, at)
            : isEmpty(account)
              ? 'Nothing is in it yet. Only what you deposit is protected.'
              : `${riskOf(account, offer)}.`}
        </p>
      </div>
      {account.key === 'main' && fuel?.low ? (
        <p className="y-wrong">
          Your main key has {atLeast(fuel.has)} {fuel.asset} for the network’s fee. That is too little to stop something in a hurry.{' '}
          {offer.onlySigns
            ? `Your wallet can’t fill that up${offer.walletFill ? ' from here' : ` yet. Send some ${fuel.asset} to ${account.owner} from another one`}.`
            : 'The next thing it signs fills that up, while your everyday wallet is open here.'}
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
                      ? 'The wallet that owns this account signs it. Open it here first.'
                      : account.key === 'next'
                        ? 'The main key on this device signs this once it has taken the account over.'
                        : 'Your main key signs this. Connect it above if it is on this device. If not, open this on the one that holds it.'}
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
            Ends the everyday wallet, every allowance and everything pending, on the network itself. Only{' '}
            {account.key === 'wallet' ? 'the wallet that owns it' : 'your main key'} names a wallet again.
            {endsClaim(account)
              ? ' It ends your friends’ claim too. Nothing leaves while that stands, so leave it alone if you asked them.'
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
          <p className="y-say">Is another account of yours missing here? Its main key brings it back.</p>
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
              ? `It withdraws nothing since ${dayOf(account.everydayUntil!)}. ${alone ? 'Give it a new end below' : 'Use it without an end'}, or switch it off.`
              : `${account.everydayUntil === undefined ? 'It has no end.' : `It withdraws until ${dayOf(account.everydayUntil)}.`} Stolen? Switch it off. Then it withdraws nothing, until your main key names it again.`}
          </p>
          <Order order={{ do: 'everyday', ...of, wallet: null }} look="Switch it off" hold="Hold to switch it off" phone={phone} red />
        </>
      ) : (
        <p className="y-lead">
          No everyday wallet. {account.key === 'wallet' || offer.everyday ? 'Name one here' : 'Open the one you want here to name it'}, and
          never one that was stolen or is still on a phone you lost.
        </p>
      )}
      {account.key === 'wallet' ? (
        <input
          className="k-field"
          value={other}
          onChange={(e) => setOther(e.target.value.trim())}
          placeholder="Another wallet of yours, 0x…"
          aria-label="The address of another wallet of yours"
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
                {lasts === NO_END ? 'It withdraws until you switch it off.' : `It withdraws until ${dayOf(until)}, then you name it again.`}
              </p>
            </>
          ) : null}
          <Order
            order={{ do: 'everyday', ...of, wallet: theirs, ...ends }}
            look={
              account.key === 'wallet' ? 'Use this one' : !same_ ? `Use ${short(theirs)}` : alone ? 'Set this end' : 'Use it without an end'
            }
            hold={!same_ ? 'Hold to use this one' : alone ? 'Hold to set this end' : 'Hold to use it without an end'}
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
    [asset, setAsset] = useState(dollar),
    [amount, setAmount] = useState<Dec>(''),
    [other, setOther] = useState(''),
    [people, setPeople] = useState(account.guardians),
    [heir, setHeir] = useState<readonly Someone[]>(account.heir ? [account.heir.who] : []),
    coin = account.coins.find((one) => one.asset === asset),
    of = { account: account.address },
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
            {friendsWords(people.length)} {people.length === 3 ? ONE_MORE : ''}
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
        <Friends all={heir} set={setHeir} most={1} />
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
    order: ProtectedOrder = pays
      ? { do: 'pay', ...of, asset, amount, to: to ?? '', ...(asked ? { slowly: true as const } : {}) }
      : { do: 'limit', ...of, asset, aDay: amount, perPayee: amount };
  return (
    <>
      {account.coins.length > 1 ? (
        <select className="k-field" value={asset} onChange={(e) => setAsset(e.target.value)} aria-label="Which coin">
          {account.coins.map((one) => (
            <option key={one.asset}>{one.asset}</option>
          ))}
        </select>
      ) : null}
      <input
        className="k-field"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.trim())}
        placeholder={
          over
            ? `Amount in ${asset}`
            : pays
              ? `Amount, ${coin?.left ?? 'unknown'} left today`
              : `New daily limit, now ${coin?.aDay ?? 'unknown'}`
        }
        aria-label={pays ? 'Amount' : 'New daily limit'}
      />
      {asks ? (
        <input
          className="k-field"
          value={other}
          onChange={(e) => setOther(e.target.value.trim())}
          placeholder="To which wallet of yours, 0x…"
          aria-label="The address of the wallet it goes to"
          spellCheck={false}
        />
      ) : null}
      {/* What it is stands before the press, and the limit before anything else. */}
      <p className={shut ? 'y-wrong' : 'y-say'}>
        {over ? (
          <b>
            {account.everydayUntil !== undefined && account.everydayUntil <= account.now
              ? `Your everyday wallet’s time was over on ${dayOf(account.everydayUntil)}. `
              : `Your everyday wallet doesn’t withdraw ${asset}. `}
          </b>
        ) : tooMuch ? (
          <b>More than today’s limit. </b>
        ) : null}
        {pays
          ? shut
            ? `Your main key has to request it.${unknownKey(account) ? ' Connect it above, or open this on the device that holds it.' : ''}`
            : asked
              ? `${tooMuch || over ? '' : account.everydayHere ? 'Your everyday wallet can’t send this yet. ' : 'Your everyday wallet isn’t open here. '}Your main key requests it. Available in ${after}, then you confirm it here.`
              : `${asks ? 'No everyday wallet is named, so say where it goes, and never to one that was stolen.' : `To your ${account.everyday ? 'everyday wallet' : 'wallet that is open here'}.`} More than today’s limit needs ${account.key === 'wallet' ? '' : 'your main key and '}${after}.`
          : `Lower: effective immediately. Higher: in ${after}, so that there is time to stop a thief.`}
      </p>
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
