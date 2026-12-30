/** Protected money as it is now: what is in it, what a stolen everyday key could take today, whatever waits, and everything that can be changed about it. */
import { useState, type JSX, type ReactNode } from 'react';
import { cmp } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Deed, Offer, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { many, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { atLeast, limitOf, linkHelp, linkTo, long, proposed } from './ends.ts';
import { Copy } from './copy.tsx';
import { helpedNow } from './helping.tsx';
import { Order } from './order.tsx';
import { MainKey, TakeOver } from './main-key.tsx';
import { Friends, NotCovered, short, Square } from './protect.tsx';
import { at, Letters, sum } from './rescue.tsx';

type Go = (act: Act) => void;
const named = (one: Someone): string => one.name ?? short(one.address);
export function deedWords(it: Deed): string {
  switch (it.what) {
    case 'pay':
      return `${many(it.amount, 18)} ${it.asset} go to ${named(it.to)}`;
    case 'limit':
      return `${many(it.aDay, 18)} ${it.asset} a day can leave`;
    case 'cap':
      return `${many(it.aDay, 18)} ${it.asset} a day can go to ${named(it.payee)}`;
    case 'guardians':
      return `Other friends: ${it.guardians.map(named).join(', ') || 'none'}`;
    case 'heir':
      return it.heir ? `${named(it.heir)} becomes your heir` : 'Nobody is your heir any more';
    case 'main key':
      return `The main key moves to ${short(it.to)}`;
    case 'leave':
      return `The whole account goes to ${short(it.to)}`;
    case 'unknown':
      return 'Something this app doesn’t know';
  }
}
/** Whatever is on its way and can still be stopped. It stands above everything else, and Stop is as wide as the page. */
export function Warnings({ account, phone }: { account: Account; phone: boolean }): JSX.Element | null {
  const { next, waiting, heir } = account,
    ask = useKnown(usePlug().protected?.mine) ?? null,
    asked = useKnown(ask ? usePlug().protected?.asked(ask) : undefined) ?? null,
    [busy, setBusy] = useState(false),
    [said, say] = useState<string | null>(null),
    part = usePlug().protected,
    canStop = account.key === 'main' || account.key === 'wallet';
  if (!alarmed(account)) return null;
  const standing = next?.overrules && canStop;
  return (
    <div className="k-warn" role="alert">
      {next ? (
        <p>
          <b>{next.by === 'guardians' ? 'Your friends say somebody else owns this' : 'Your account can go to another main key now'}</b>
          {next.by === 'guardians'
            ? `Nothing leaves until then. On ${at(next.from)} it goes to ${short(next.key)}.`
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
              ? `Your main key asked for it. It can be done from ${at(one.from)}. If it wasn’t you, stop it.`
              : `Your main key asked for it, and the wait is over. Until ${at(one.until)} it can be done. If it wasn’t you, stop it.`}
          </p>
          {canStop && account.restsUntil === null && account.now >= one.from ? (
            <Order order={{ do: 'finish', id: one.id }} look="It was me, do it now" hold="Hold to do it" phone={phone} quiet />
          ) : null}
        </div>
      ))}
      {!canStop ? (
        <p>Your main key stops it. Open this on the device that holds it.</p>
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
                void part!.ask('lost').then((out) => {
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
          order={{ do: heir?.opens && !next && waiting.length === 0 ? 'alive' : 'stop' }}
          look="Stop it"
          hold="Hold to stop it"
          phone={phone}
          red
        />
      )}
    </div>
  );
}
/** Something is on its way that the person may not have asked for. */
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
export const alarmed = (account: Account): boolean =>
  account.key !== 'next' && (!!account.next || account.waiting.length > 0 || !!account.heir?.opens);
/** What the easiest theft gets. With the wallet that is open here as its owner, as after an inheritance, that is all of it, and no everyday key stands before it. */
export const riskOf = (account: Account, offer: Offer | null): string =>
  account.key === 'wallet'
    ? `Whoever has the wallet that is open here can take ${offer ? sum(limitOf(account, offer)) : 'some'} a day, and all of it ${offer ? `after ${long(offer.waits.slow)}` : 'later'}`
    : `A stolen everyday key could take ${sum(account.canTake)} today`;
/** The first thing they see of it, in the account beside how they get in. */
export function State({ go }: { go: Go }): JSX.Element | null {
  const part = usePlug().protected,
    here = useKnown(part?.here),
    account = useKnown(part?.account),
    offer = useKnown(part?.offer) ?? null,
    helps = useKnown(part?.helps) ?? [],
    worried = helps.find((one) => helpedNow(one).worry);
  if (here !== true) return null;
  const people = helps.length ? (
    <button type="button" className={`press quiet k-door${worried ? ' alarm' : ''}`} onClick={() => go({ do: 'helped' })}>
      <Mark of={worried ? 'alarm' : 'person'} />
      <span>
        People you help
        <small>{worried ? helpedNow(worried).head : helps.map(({ who }) => named(who)).join(', ')}</small>
      </span>
    </button>
  ) : null;
  if (!account)
    return (
      <>
        <button type="button" className="press quiet k-door" onClick={() => go({ do: 'protect' })}>
          <Mark of="alarm" />
          <span>
            Protect your money
            <small>Now whoever has your wallet’s key can take all of it at once</small>
          </span>
        </button>
        {people}
      </>
    );
  const alarm = alarmed(account);
  return (
    <>
      <button type="button" className={`press quiet k-door${alarm ? ' alarm' : ''}`} onClick={() => go({ do: 'kept money' })}>
        <Mark of={alarm ? 'alarm' : 'lock'} />
        <span>
          {alarm ? 'Something waits. Look at it now' : `${sum(account.inside)} is protected`}
          <small>{account.restsUntil !== null ? 'Nothing leaves at the moment' : riskOf(account, offer)}</small>
        </span>
      </button>
      {people}
    </>
  );
}

const PARTS = ['Send in', 'Send back', 'A day out of it', 'Friends', 'Heir', 'Everyday wallet', 'Main key'] as const;
export function Kept({ phone, go }: { phone: boolean; go: Go }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    account = useKnown(part?.account) ?? null,
    fuel = useKnown(part?.fuel) ?? null,
    [open, setOpen] = useState<(typeof PARTS)[number] | null>(null);
  if (!offer || !account) return <p className="y-say">The network can’t be read right now.</p>;
  const signs = account.key === 'main' || account.key === 'wallet',
    more: Readonly<Record<(typeof PARTS)[number], ReactNode>> = {
      'Send in': null,
      'Send back': account.coins.map((one) => `${one.holds === null ? 'unknown' : many(one.holds)} ${one.asset}`).join(', '),
      'A day out of it':
        account.restsUntil !== null
          ? 'nothing for now'
          : `${sum(account.coins.find((one) => one.asset === offer.dollar)?.left ?? account.canTake)} left today`,
      Friends: account.guardians.length ? `${account.need} of ${account.guardians.length} bring you back` : 'nobody can bring you back',
      Heir: account.heir ? named(account.heir.who) : 'nobody',
      'Everyday wallet': account.everyday ? short(account.everyday) : 'none',
      'Main key':
        account.key === 'main' ? 'on this device' : account.key === 'wallet' ? 'the wallet that is open here' : 'on another device',
    };
  return (
    <div className="k-set">
      <Warnings account={account} phone={phone} />
      <TakeOver account={account} phone={phone} />
      <div className="k-now">
        <h1>{account.inside === null ? 'Not all of it can be read' : sum(account.inside)}</h1>
        <p>
          {account.restsUntil !== null
            ? `Nothing leaves until it is clear whose it is, ${at(account.restsUntil)} at the latest.`
            : account.inside === '0'
              ? 'Nothing is in it yet. Only what you send in is protected.'
              : `${riskOf(account, offer)}.`}
        </p>
      </div>
      {signs && fuel?.low ? (
        <p className="y-wrong">
          Your main key has {atLeast(fuel.has)} {fuel.asset} for the network’s fee. That is too little to stop something in a hurry. The
          next thing it signs fills that up, while your everyday wallet is open here.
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
                {one === 'Main key' ? (
                  <MainKey account={account} phone={phone} />
                ) : one !== 'Send in' && !(one === 'Send back' && account.everydayHere) && !signs ? (
                  <p className="y-say">Your main key signs this. Open it on the device that holds it.</p>
                ) : (
                  <Change what={one} account={account} offer={offer} phone={phone} />
                )}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="y-doors">
        <button type="button" className="press quiet" onClick={() => go({ do: 'key lost' })}>
          <Mark of="key" />
          <span>I lost my main key</span>
        </button>
        <button type="button" className="press quiet" onClick={() => go({ do: 'key taken' })}>
          <Mark of="alarm" />
          <span>Somebody else has it</span>
        </button>
      </div>
      {phone ? <NotCovered /> : null}
    </div>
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
    typed = /^\d{1,18}(\.\d{1,18})?$/.test(amount) && !/^0+(\.0+)?$/.test(amount);
  if (what === 'Send in')
    return (
      <>
        <p className="y-lead">Send it here from any wallet, on {account.network} only.</p>
        {phone ? null : <Square of={account.address} label="The address as a code" />}
        <p className="k-address">{account.address}</p>
        <Press quiet press={() => void navigator.clipboard.writeText(account.address)}>
          Copy the address
        </Press>
      </>
    );
  if (what === 'Everyday wallet')
    return (
      <>
        <p className="y-lead">Is it stolen? Switch it off. Nothing pays every day then, until your main key names another.</p>
        <Order
          order={{ do: 'everyday', wallet: null }}
          look="Switch it off"
          hold="Hold to switch it off"
          phone={phone}
          red
          off={!account.everyday}
        />
        {account.key === 'wallet' ? (
          <>
            <input
              className="k-field"
              value={other}
              onChange={(e) => setOther(e.target.value.trim())}
              placeholder="Another wallet of yours, 0x…"
              aria-label="The address of another wallet of yours"
              spellCheck={false}
            />
            <Order
              order={{ do: 'everyday', wallet: other }}
              look="Use this one"
              hold="Hold to use this one"
              phone={phone}
              quiet
              off={!other}
            />
          </>
        ) : offer.everyday && offer.everyday.toLowerCase() !== account.everyday?.toLowerCase() ? (
          <Order
            order={{ do: 'everyday', wallet: offer.everyday }}
            look={`Use ${short(offer.everyday)}`}
            hold="Hold to use this one"
            phone={phone}
            quiet
          />
        ) : null}
      </>
    );
  if (what === 'Friends') {
    const { need, overrule } = proposed(people.length),
      order: ProtectedOrder = people.length
        ? { do: 'guardians', guardians: people, need, overrule }
        : { do: 'guardians', guardians: [], need: 0, overrule: 0 };
    return (
      <>
        {account.guardians.length ? <Tell account={account} who="each of them" /> : null}
        <Friends all={people} set={setPeople} />
        <Order
          order={order}
          hold={`Hold to ask for it, it counts after ${long(offer.waits.slow)}`}
          phone={phone}
          off={people.length > 0 && people.length < 3}
        />
      </>
    );
  }
  if (what === 'Heir')
    return (
      <>
        {account.heir ? <Tell account={account} who="your heir" /> : null}
        <Friends all={heir} set={setHeir} most={1} />
        <Order
          order={{ do: 'heir', heir: heir[0] ?? null, silence: heir[0] ? offer.waits.silence : 0 }}
          hold={`Hold to ask for it, it counts after ${long(offer.waits.slow)}`}
          phone={phone}
        />
      </>
    );
  const signs = account.key === 'main' || account.key === 'wallet',
    pays = what === 'Send back',
    /** Whoever inherited it owns it with the wallet that is open here, and may have named no other yet. */
    to = account.everyday ?? (account.key === 'wallet' && offer.everydayHere ? offer.everyday : null),
    tooMuch = pays && typed && coin !== undefined && to !== null && cmp(amount, coin.left) > 0,
    order: ProtectedOrder = pays
      ? { do: 'pay', asset, amount, to: to ?? '', ...(tooMuch && signs ? { slowly: true as const } : {}) }
      : { do: 'limit', asset, aDay: amount, perPayee: amount };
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
        placeholder={pays ? `How much, ${coin?.left ?? 'unknown'} left today` : `A day, now ${coin?.aDay ?? 'unknown'}`}
        aria-label={pays ? 'How much' : 'How much a day'}
      />
      <Order
        order={order}
        hold={pays ? 'Hold to send it back' : 'Hold to set it'}
        phone={phone}
        done={() => pays && setAmount('')}
        off={pays ? !typed || !to : !typed && amount !== '0'}
      />
      <p className="y-say">
        {pays
          ? tooMuch && signs
            ? `That is more than today’s limit. Your main key asks for it, and after ${long(offer.waits.slow)} you confirm it here once more.`
            : `It goes to your ${account.everyday ? 'everyday wallet' : 'wallet that is open here'}. More than today’s limit needs your main key and ${long(offer.waits.slow)}.`
          : `Less counts at once. More counts after ${long(offer.waits.slow)}, so that a thief can’t raise it unseen.`}
      </p>
    </>
  );
}
