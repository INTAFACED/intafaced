/** The page behind a link. Whoever opens it sees who is paid, how much and when, pays from a wallet of their own, and gets into the group. No account. */
import type { Arrived, Page as Sold, Payment, Purchase } from '@intafaced/get-paid-contract';
import { FIRST_MINUTES, OPEN_ARRIVE, TEST_NETWORKS } from '@intafaced/get-paid-contract';
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { NO_YES, takeBack, toRoom } from '../get-paid/back';
import { ChatWindow } from '../get-paid/chat';
import {
  askStop,
  CHAT,
  counted,
  dayOf,
  extraOf,
  isAllBack,
  firstOf,
  isShort,
  most,
  NEXT,
  nextSays,
  isChecking,
  isNeverLeft,
  isRunOut,
  paymentSays,
  PER,
  seatSays,
  shutSays,
  standing,
  sum,
  total,
  when,
  who,
} from '../get-paid/words';
import { Trades } from '../get-paid/trades';
import {} from '../speech/speaks';
import { SpeechSwitch } from '../speech/switch';
import { SpeechIs, useSpeech, type Speech } from '../speech/speech';
import { Pane, Pool } from '../ui/glass/pool';
import { Six } from '../ui/rooms/pays-to';
import { ReceiptFile } from '../ui/rooms/receipt-file';
import { ask } from './calls';
import { Fund, isEnough, Left, TopUp } from './from-exchange';
import { asksSix, hasLost, isLarge, lastSix } from '../get-paid/whose';
import { codeOf, inOurApp, playSum, usePayPage, type PayPage } from './use-page';
import { hasMade, MAY_MAKE } from './wallets';

/** The build says which money it is for (`moneyMode` in deployment/test-banner.mjs), so this stands there before anything is read. */
function Money(): JSX.Element | null {
  const { say } = useSpeech();
  return import.meta.env['VITE_MONEY'] === 'real' ? null : <p className="gp-money">{say('Simulated funds. No real dollars move.')}</p>;
}
/** So many are signed at once unless somebody picks more. */
const AT_FIRST = 3;

export function PayPage(): JSX.Element {
  const at = location.pathname.replace(/\/$/, '');
  if (at === '/pay/discord/group') return <ToRoom />;
  return at === '/pay/discord' ? <FromDiscord /> : <ByLink />;
}
/** A leader let our bot into their server. Only their room can take it from here, because they are signed in there. */
function ToRoom(): null {
  useEffect(() => location.replace(toRoom(takeBack())), []);
  return null;
}

/** Whoever said yes in Discord comes back here, in whichever browser it opened. */
function FromDiscord(): JSX.Element {
  const [back] = useState(takeBack),
    [came, set] = useState<Arrived | string | null>(back === null ? NO_YES : null),
    asked = useRef(false);
  useEffect(() => {
    if (back === null || asked.current) return;
    asked.current = true;
    void ask(OPEN_ARRIVE, { body: { chat: 'discord', ...back } }).then((said) => set(said.ok ? said.value : said.words));
  }, [back]);
  const done = came !== null && typeof came !== 'string' ? came : null;
  return (
    <Pool calm={0.8}>
      <div className="glass surfaceControls gp-page" data-rolls="">
        <header>
          <img src="/brand/lockup-topbar.svg" alt="INTAFACED" height="20" />
        </header>
        <main className="alone">
          <Pane className="gp-act" r={12}>
            <h1>{came === null ? 'Connecting Discord' : done ? 'Discord connected' : 'Discord not connected'}</h1>
            <p role="status">{done?.says ?? (typeof came === 'string' ? came : ' ')}</p>
            {done?.link ? (
              <a className="press" href={done.link}>
                Open Discord
              </a>
            ) : null}
            {done?.code ? (
              <a className="press quiet" href={`/pay/${done.code}`}>
                View your purchase
              </a>
            ) : null}
            <Money />
          </Pane>
        </main>
      </div>
    </Pool>
  );
}

function ByLink(): JSX.Element {
  const p = usePayPage(codeOf(location.pathname)),
    { page: its, nothing, unread, bought } = p.now,
    { speech } = p,
    { say } = speech,
    // What somebody bought says itself how much of it is free.
    page =
      its !== null && bought !== null && !['over', 'to_sign'].includes(bought.state) ? { ...its, freeDays: bought.freeDays ?? 0 } : its,
    [chat, open] = useState<string | null>(null),
    [picked, pick] = useState(AT_FIRST),
    months = page?.kind === 'member' ? Math.min(picked, page.months) : 1,
    // Money of theirs that bought nothing is the first thing they have to read, where nothing can be bought any more. Anywhere else it stands above the ways to pay.
    isDone = page !== null && page.shut !== null && ['paid', 'closed', 'ended'].includes(page.shut),
    member = bought !== null && (!['over', 'to_sign'].includes(bought.state) || (isDone && extraOf(bought) !== undefined));
  // The wallet this page made needs nobody to open it.
  const { choose } = p,
    comes = member && bought.address === null && p.now.payer === null && page?.practice === true && hasMade();
  // Once. When it can't be opened they press, and the service isn't asked again and again.
  const came = useRef(false);
  useEffect(() => {
    if (!comes || came.current) return;
    came.current = true;
    void choose(null);
  }, [comes, choose]);
  // What they waited for with the address in front of them has come: the news of it stands at the top.
  const top = useRef<HTMLDivElement>(null),
    waited = useRef(false),
    waits = bought?.state === 'to_fund';
  useEffect(() => {
    if (waited.current && !waits && top.current) top.current.scrollTop = 0;
    waited.current = waits;
  }, [waits]);
  useEffect(() => {
    if (its) document.title = `${its.title}, ${speech.money(sum(its.amount))}${its.every ? ` ${PER[its.every]}` : ''}`;
  }, [its, speech]);
  useEffect(() => void (document.documentElement.lang = speech.lang), [speech]);
  return (
    <SpeechIs.Provider value={speech}>
      <Pool calm={0.8}>
        <div ref={top} className="glass surfaceControls gp-page" data-rolls="">
          <header>
            <img src="/brand/lockup-topbar.svg" alt="INTAFACED" height="20" />
            <a href="/my/get-paid">{say('Create your own payment link')}</a>
            {page === null ? nothing ? <SpeechSwitch /> : null : page.kind === 'sale' ? <SpeechSwitch /> : null}
          </header>
          {nothing ? (
            <Alone title={say('Link not found')}>{say('Ask the sender for a new one. Nothing was charged.')}</Alone>
          ) : page === null ? (
            <Alone title={say(unread === null ? 'Loading' : 'This page can’t be loaded right now')}>{unread ?? ' '}</Alone>
          ) : (
            <main data-bought={member || undefined}>
              <What page={page} bought={member ? bought : null} />
              <Pane className="gp-act" r={12}>
                {chat !== null ? (
                  <ChatWindow call={p.chat(chat)} moved={() => void p.look()} close={() => open(null)} />
                ) : bought?.state === 'to_fund' && bought.address ? (
                  <Fund p={p} page={page} bought={bought} address={bought.address} />
                ) : member ? (
                  <Mine p={p} page={page} bought={bought} open={open} />
                ) : (
                  <>
                    {bought?.address ? <Left p={p} page={page} bought={bought} address={bought.address} /> : null}
                    <Buy p={p} page={page} was={bought} months={months} pick={pick} />
                  </>
                )}
              </Pane>
              {(page.shut !== null && bought === null) || p.now.swapped || (!member && hasLost(page, location.hash)) ? null : (
                <Steps
                  page={page}
                  bought={member ? bought : null}
                  months={months}
                  place={p.now.place?.purchase ?? null}
                  invited={p.now.invited}
                  sends={member && bought.address ? true : p.now.payer?.made !== undefined}
                  unsent={member && p.unsent() !== null}
                />
              )}
            </main>
          )}
        </div>
      </Pool>
    </SpeechIs.Provider>
  );
}
const Alone = ({ title, children }: { title: string; children: ReactNode }): JSX.Element => (
  <main className="alone">
    <Pane className="gp-act" r={12}>
      <h1>{title}</h1>
      <p>{children}</p>
      <Money />
    </Pane>
  </main>
);

function What({ page, bought }: { page: Sold; bought: Purchase | null }): JSX.Element {
  const { leader, group, invoice } = page,
    speech = useSpeech(),
    { say, money } = speech,
    name = who(leader.handle, speech),
    since = speech.date(dayOf(leader.since), leader.since);
  return (
    <Pane className="gp-what" r={12}>
      <div className="gp-who">
        <i aria-hidden>{(page.shop ?? leader.handle ?? '?').replace(/^@/, '').slice(0, 1).toUpperCase()}</i>
        <div>
          <b>{page.shop ?? name}</b>
          <small>
            {/* A shop is called whatever its owner writes. Who that is stands beside it. */}
            {page.shop === null ? say('Seller since {day}', { day: since }) : say('{name}, seller since {day}', { name, day: since })}
          </small>
        </div>
      </div>
      <h1>{page.title}</h1>
      <p className="gp-price">
        <strong>{money(sum(bought?.amount ?? page.amount))}</strong>
        {page.every ? (
          <span>
            {PER[page.every]}
            {page.every === 'minute' && page.freeDays === 0 ? `, the first lasts ${FIRST_MINUTES} minutes` : null}
          </span>
        ) : null}
      </p>
      <Money />
      {leader.trading ? <Trades trading={leader.trading} /> : null}
      {invoice ? (
        <table>
          <caption>
            Invoice {invoice.number} for {invoice.to}. Due {dayOf(invoice.dueAt)}.
          </caption>
          <tbody>
            {invoice.lines.map((l, i) => (
              <tr key={`${i} ${l.words}`}>
                <td>{l.words}</td>
                <td>{l.count === 1 ? sum(l.each) : `${l.count} × ${sum(l.each)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <dl>
        {page.kind === 'sale' && page.dueAt !== null && bought === null && page.shut === null ? (
          <Fact name={say('Pay by')}>{speech.date(when(page.dueAt), page.dueAt)}</Fact>
        ) : null}
        {group ? <Fact name="Includes">{`${group.title ?? 'The group'}, on ${CHAT[group.chat]}`}</Fact> : null}
        {page.freeDays > 0 ? <Fact name="Free trial">{`${page.freeDays} ${page.freeDays === 1 ? 'day' : 'days'}`}</Fact> : null}
        <Fact name={say('Currency')}>{say('{coin}, on {network}', { coin: page.network.coin, network: page.network.name })}</Fact>
        <Fact name={say('Network fee')}>
          {say(page.sends === 'buyer' ? 'Paid by your wallet, usually less than a cent' : 'Free. INTAFACED pays it')}
        </Fact>
        {page.sends === 'buyer' && page.signed ? <Fact name={say('Address')}>{say('Signed by the seller’s wallet')}</Fact> : null}
      </dl>
    </Pane>
  );
}
const Fact = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** So many months one signs for at once. A wallet asks for each, so with one's own it is fewer unless more are chosen. */
const SOME = [1, 3, 6, 12] as const;

function Buy({
  p,
  page,
  was,
  months,
  pick,
}: {
  p: PayPage;
  page: Sold;
  was: Purchase | null;
  months: number;
  pick(months: number): void;
}): JSX.Element {
  const { payer, doing, no, wallets, invited, place, used } = p.now,
    [name, call] = useState(''),
    [six, type] = useState(''),
    speech = useSpeech(),
    { say, money } = speech,
    compares = asksSix(page, location.hash),
    member = page.kind === 'member';
  if (p.now.swapped)
    return (
      <>
        <h2>{say('Don’t pay here')}</h2>
        <p role="alert">
          {say(
            'This page names another address than the seller gave. Nothing was charged. Ask the seller, in person or by phone, for a new link.',
          )}
        </p>
      </>
    );
  // Before the page's own words: while this was open the link was theirs, so what was read of it then is old.
  if (was !== null && isRunOut(was, page.sends))
    return (
      <>
        <h2>{say('Not sent in time')}</h2>
        <p role="status">{say('The time to send it is over. We’re checking that nothing left your wallet.')}</p>
      </>
    );
  // What became of the payment they approved here before.
  const before =
    was !== null && was.state === 'over' && was.address === null && !member ? <p role="status">{standing(was, speech)}</p> : null;
  if (page.shut === null && hasLost(page, location.hash))
    return (
      <>
        <h2>{say('Don’t pay here')}</h2>
        <p role="alert">{say('This link has lost the seller’s address. Nothing was charged. Ask the seller for the whole link.')}</p>
      </>
    );
  if (page.shut !== null) {
    const [title, why] = shutSays({ ...page, shut: page.shut }, speech);
    return (
      <>
        <h2>{title}</h2>
        {page.shut === 'paid' ? null : before}
        <p>
          {page.shut === 'paid' && before !== null && isNeverLeft(was) ? say('Somebody else paid this. Nothing left your wallet.') : why}
        </p>
        {(page.shut === 'paid' && page.kind === 'sale') || page.busyUntil ? (
          <>
            <p>
              {say(
                page.busyUntil
                  ? 'Was that you? Open the wallet you approved it with, and send it from there.'
                  : 'Did you pay this? Your receipt also says what was given back.',
              )}
            </p>
            <div className="gp-wallets">
              {wallets.map((w) => (
                <button key={w.info.uuid} type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.reopen(w)}>
                  {w.info.icon ? <img src={w.info.icon} alt="" width="18" height="18" /> : null}
                  {w.info.name}
                </button>
              ))}
              <button type="button" className="press quiet" onClick={() => location.assign(inOurApp(page))}>
                {say('Open it in your INTAFACED account')}
              </button>
            </div>
            {wallets.length === 0 ? (
              <p className="note">
                {say('Paid without an account? Open your private link, or this page in the browser of the wallet you paid with.')}
              </p>
            ) : null}
            <No words={no} />
          </>
        ) : null}
      </>
    );
  }
  if (payer === null)
    return (
      <>
        <h2>{invited ? 'You’re invited' : say(was !== null ? 'Your earlier purchase' : 'Payment method')}</h2>
        <p>
          {invited
            ? `${who(page.leader.handle)} invited you. Open your wallet to see your first payment date before you authorize anything.`
            : was !== null
              ? standing(was, speech)
              : say('No account needed. Nothing is charged before you approve it.')}
        </p>
        <div className="gp-wallets">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="press" disabled={doing !== null} onClick={() => void p.choose(w)}>
              {w.info.icon ? <img src={w.info.icon} alt="" width="18" height="18" /> : null}
              {w.info.name}
            </button>
          ))}
          {page.practice && MAY_MAKE ? (
            <button
              type="button"
              className={`press${wallets.length > 0 ? ' quiet' : ''}`}
              disabled={doing !== null}
              onClick={() => void p.choose(null)}
            >
              {doing ?? say('Use a new wallet with {amount}', { amount: money(sum(playSum(page))) })}
            </button>
          ) : null}
          {page.practice && MAY_MAKE && !invited && page.kind !== 'sale' ? (
            <button type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.byAddress()}>
              Pay from an exchange
            </button>
          ) : null}
          {/* With real money an account pays by no link yet, so nobody is sent there for nothing. */}
          {!(page.network.chainId in TEST_NETWORKS) ? null : (
            <button type="button" className="press quiet" onClick={() => location.assign(inOurApp(page))}>
              {say('Pay with your INTAFACED account')}
            </button>
          )}
        </div>
        {wallets.length === 0 ? (
          <p className="note">
            {say('On a phone, open this page in your wallet’s browser. On a computer, installed wallets appear here.')}
          </p>
        ) : null}
        <p className="note">{say('Bought this on another device? Connect the wallet you paid with.')}</p>
        <No words={no} />
      </>
    );
  const from = (
    <button type="button" className="gp-payer" disabled={doing !== null} onClick={p.leave}>
      <span>
        {payer.made ? 'From an exchange' : payer.name === 'New wallet' ? say('New wallet') : payer.name}{' '}
        {payer.made ? null : <small>{short(payer.address)}</small>}
      </span>
      <u>{say('Change')}</u>
    </button>
  );
  if (invited && place === null)
    return (
      <>
        <h2>{used ? 'Invite already used' : 'You’re invited'}</h2>
        {from}
        {used ? null : (
          <button type="button" className="m-go" disabled={doing !== null} onClick={() => void p.seePlace()}>
            {doing ?? 'View your invite'}
          </button>
        )}
        <No words={no} />
        {no === null ? null : (
          <button type="button" className="press quiet" disabled={doing !== null} onClick={p.asNew}>
            Join as a new member
          </button>
        )}
      </>
    );
  return (
    <>
      <h2>{member ? `Join ${page.group?.title ?? page.title}` : say('Pay {amount}', { amount: money(sum(page.amount)) })}</h2>
      {before}
      {from}
      {place ? <p className="gp-first">{firstOf(place.purchase)}</p> : null}
      {page.kind === 'sale' || place ? null : (
        <label className="gp-field">
          <span>{member ? 'Name in the group' : 'Your name'}</span>
          <input
            value={name}
            maxLength={80}
            placeholder={`Shown to ${who(page.leader.handle)}`}
            autoComplete="nickname"
            onChange={(e) => call(e.target.value)}
          />
        </label>
      )}
      {member && page.every ? (
        <>
          <div className="gp-field">
            <span>Authorize</span>
            <div className="m-mini" role="group" aria-label="How long to authorize payments for">
              {SOME.filter((n) => n <= page.months).map((n) => (
                <button key={n} type="button" aria-pressed={n === months} disabled={doing !== null} onClick={() => pick(n)}>
                  {n === 1 ? counted[page.every!](1) : n}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
      {compares ? <Six large={isLarge(page)} className="gp-field" value={six} type={type} /> : null}
      <p className="gp-most">
        <b>{most(page, months, speech)}</b>
        {page.every === null
          ? null
          : months === 1
            ? ` We ask you again before ${NEXT[page.every]}. If you don’t renew, it ends.`
            : `, one ${PER[page.every].replace(/^a /, 'each ')}. The money stays ${payer.made ? 'at your address' : 'in your wallet'} until each date, and you can cancel before any payment.`}
      </p>
      <button
        type="button"
        className="m-go"
        disabled={doing !== null || (compares && six.trim().length < lastSix(page.leader.wallet).length)}
        onClick={() => void p.buy({ months, name, six })}
      >
        {doing ??
          (payer.made
            ? was?.address && isEnough(was.address, page)
              ? `Pay ${sum(page.amount)} from this address`
              : 'Show address'
            : member
              ? 'Authorize and join'
              : say('Pay {amount}', { amount: money(sum(page.amount)) }))}
      </button>
      {payer.made ? (
        <p className="note">
          You get a personal address for this purchase. Money sent there can only pay for this, and anything extra stays yours.
        </p>
      ) : (
        <button type="button" className="gp-was" disabled={doing !== null} onClick={() => void p.find()}>
          {say('Already bought this?')}
        </button>
      )}
      <No words={no} />
    </>
  );
}
const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
const No = ({ words }: { words: string | null }): JSX.Element | null =>
  words === null ? null : (
    <p className="warn" role="alert">
      {words}
    </p>
  );

/** Signed once, and stopped before it left. */
const isBack = ({ state, why }: Payment): boolean => ['stopping', 'stopped'].includes(state) && why !== 'sent';

function Mine({ p, page, bought, open }: { p: PayPage; page: Sold; bought: Purchase; open(door: string): void }): JSX.Element {
  const { signer, doing, no, wallets } = p.now,
    payer = bought.address ? signer : p.now.payer,
    { seat, asks, can } = bought,
    speech = useSpeech(),
    { say, money } = speech,
    [sure, ask] = useState(false),
    taken = bought.payments.filter(isBack),
    loose = taken.some((x) => x.state === 'stopping'),
    entry = seat !== null && seat.door !== null && seat.state !== 'in',
    [first] = bought.payments,
    unsent = p.unsent(),
    lacks = bought.payments.some(isShort);
  const extra = extraOf(bought);
  const title = extra
    ? say(extra.back !== '0' ? 'Refunded' : page.shut === 'paid' ? 'Came twice' : 'Bought nothing')
    : bought.state === 'on'
      ? seat === null || seat.state === 'in'
        ? bought.kind === 'member'
          ? 'Membership active'
          : say(isAllBack(bought) ? 'Refunded' : first?.final === false ? 'Received' : 'Paid')
        : seatSays[seat.state]
      : bought.state === 'door'
        ? 'Join the group'
        : bought.state === 'short'
          ? asks === 'cheaper'
            ? 'Price dropped'
            : say('Past due')
          : bought.state === 'ends'
            ? say('Canceled')
            : bought.state === 'paused'
              ? isChecking(bought)
                ? say('Check in progress')
                : say('Paused')
              : bought.state === 'going'
                ? unsent !== null
                  ? say('Not sent yet')
                  : lacks
                    ? say('Insufficient funds')
                    : first?.undone
                      ? say('Not paid yet')
                      : say('Sending payment')
                : say('Status can’t be read right now');
  return (
    <>
      <h2>{title}</h2>
      <p>
        {unsent === null
          ? standing(bought, speech)
          : say('You’ve signed it, and your wallet hasn’t sent it. Send it by {time}, or it’s over and nothing is paid.', {
              time: speech.date(when(unsent.payBefore), unsent.payBefore),
            })}
      </p>
      {unsent === null ? null : payer !== null ? (
        <button type="button" className="m-go" disabled={doing !== null} onClick={() => void p.goOn(null)}>
          {doing ?? say('Send {amount}', { amount: money(sum(unsent.amount)) })}
        </button>
      ) : (
        <div className="gp-wallets">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="press" disabled={doing !== null} onClick={() => void p.goOn(w)}>
              {say('Send it from {wallet}', { wallet: w.info.name })}
            </button>
          ))}
        </div>
      )}
      {bought.address ? (
        <TopUp p={p} page={page} bought={bought} address={bought.address} />
      ) : bought.state === 'short' && lacks ? (
        <p className="note">
          {say('Add {amount} to {wallet}, and it’s charged automatically.', {
            amount: money(sum(bought.amount)),
            wallet: payer ? short(payer.address) : say('the wallet you paid with'),
          })}
        </p>
      ) : null}
      {seat !== null && entry ? (
        <button
          type="button"
          className="m-go"
          onClick={() => (page.practice ? open(seat.door!) : window.open(seat.door!, '_blank', 'noopener'))}
        >
          Open {CHAT[seat.chat]}
        </button>
      ) : null}
      {seat !== null && can.includes('door') ? (
        <button type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.newDoor()}>
          Use another {CHAT[seat.chat]} account
        </button>
      ) : null}
      {asks === 'skipped' ? (
        <Ask
          words="Pay now to keep your membership."
          does={`Pay ${sum(bought.amount)} now`}
          off={doing !== null || payer === null}
          press={() => void p.renew(1)}
        />
      ) : asks === 'cheaper' ? (
        <Ask
          words={`The price dropped to ${sum(bought.amount)}. Authorize it to replace the higher price, which is then never charged. No payments are added.`}
          does="Authorize lower price"
          off={doing !== null || payer === null}
          press={() => void p.renew(AT_FIRST)}
        />
      ) : asks === 'again' ? (
        <Ask
          words={`Your last authorized payment is coming up. Renew, or your membership ends. ${most(bought, AT_FIRST)}.`}
          does="Renew"
          off={doing !== null || payer === null}
          press={() => void p.renew(AT_FIRST)}
        />
      ) : asks === 'stop' ? (
        <Ask
          words="You left the group, so no new payments are charged."
          does="Keep membership"
          off={doing !== null}
          press={() => void p.stay()}
        />
      ) : null}
      {payer === null && (asks === 'skipped' || asks === 'cheaper' || asks === 'again' || loose) ? (
        <div className="gp-wallets">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.choose(w)}>
              {say('Open {wallet}', { wallet: w.info.name })}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="gp-pays">
        {bought.payments
          .filter((x) => !['to_sign', 'planned'].includes(x.state) && !isBack(x))
          .slice(-4)
          .map((x) => (
            <Line key={x.id} pay={x.id === unsent?.id ? { ...x, state: 'held', why: 'yours' } : x} every={bought.every} />
          ))}
        {taken.length > 0 ? (
          <li>
            <span>{taken.length === 1 ? say('1 more payment') : say('{n} more payments', { n: taken.length })}</span>
            <small>{say(taken.every((x) => x.state === 'stopped') ? 'Canceled, never charged' : 'Canceling')}</small>
            <b>{money(sum(total(taken.map((x) => x.amount))))}</b>
          </li>
        ) : null}
        {bought.next ? (
          <li>
            <span>{speech.date(when(bought.next.at, bought.every), bought.next.at)}</span>
            <small>{nextSays(bought, speech)}</small>
            <b>{money(sum(bought.next.amount))}</b>
          </li>
        ) : null}
      </ul>
      {bought.kind !== 'member' && bought.state === 'on' && first?.final ? (
        <p className="note">
          {say('Payment ID')} <code>{first.id}</code>
        </p>
      ) : null}
      {can.includes('stop') && bought.kind === 'member' ? (
        sure ? (
          <div className="gp-sure">
            <p>{askStop(bought)}</p>
            <button type="button" className="press quiet" onClick={() => ask(false)}>
              Back
            </button>
            <button type="button" className="press down" disabled={doing !== null} onClick={() => void p.stop().then(() => ask(false))}>
              {doing ?? 'Cancel membership'}
            </button>
          </div>
        ) : (
          <button type="button" className="press quiet" onClick={() => ask(true)}>
            Cancel membership
          </button>
        )
      ) : null}
      {bought.kind !== 'member' && first?.state === 'paid' ? <ReceiptFile get={p.receipt} /> : null}
      {page.backTo && bought.state === 'on' ? (
        <a className="press" href={page.backTo.url} rel="noreferrer">
          {say('Back to {shop}', { shop: page.backTo.shop })}
        </a>
      ) : null}
      {bought.kind === 'once' && bought.state === 'on' ? (
        <button type="button" className="press quiet" onClick={p.again}>
          Buy again
        </button>
      ) : null}
      {bought.address ? <Left p={p} page={page} bought={bought} address={bought.address} /> : null}
      {entry ? null : <Elsewhere p={p} stops={can.includes('stop') && bought.kind === 'member'} group={seat !== null} />}
      <No words={no} />
    </>
  );
}
/** This browser alone knows the purchase, so its owner takes the way to it along. They are asked for that once, and find it here afterwards. */
function Elsewhere({ p, stops, group }: { p: PayPage; stops: boolean; group: boolean }): JSX.Element | null {
  const own = p.own(),
    { say } = useSpeech(),
    [said, copied] = useState<'yes' | 'no' | null>(null);
  if (own === null) return null;
  const pays = p.now.signer !== null;
  const copy = () =>
      navigator.clipboard.writeText(own.link).then(
        () => (copied('yes'), p.keptIt()),
        () => copied('no'),
      ),
    button = (loud: boolean) => (
      <button type="button" className={loud ? 'press' : 'press quiet'} onClick={() => void copy()}>
        {say(said === 'yes' ? 'Copied' : 'Copy private link')}
      </button>
    ),
    shown = said === 'no' ? <code>{own.link}</code> : null;
  if (!own.kept)
    return (
      <div className="gp-ask">
        <p>
          <b>{stops ? 'Save this link to manage or cancel your membership.' : say('Save this link to see your purchase again.')}</b>{' '}
          {say('You have no account, so without the link only this browser can open it.')}
          {group ? ' Leaving the group also cancels the payments.' : ''}
          {pays ? ' It also gives access to the money at your address, so keep it secret.' : null}
        </p>
        {button(true)}
        {shown}
        <button type="button" className="press quiet" onClick={p.keptIt}>
          {say('Not now')}
        </button>
      </div>
    );
  return (
    <div className="gp-else">
      <div>
        {button(false)}
        {pays ? null : (
          <button
            type="button"
            className="press quiet"
            disabled={p.now.doing !== null}
            onClick={() => void p.anew().then(() => copied(null))}
          >
            {say('Create new link')}
          </button>
        )}
      </div>
      {shown}
      <p className="note">
        {stops ? 'Opens this page on any device, to view or cancel.' : say('Opens this page on any device.')}{' '}
        {pays
          ? 'Anyone with the link can also send away the money at your address, so keep it secret.'
          : say('Anyone with the link can do the same, but not pay with it. A new link replaces the old one.')}
        {stops && group ? ' Leaving the group also cancels the payments.' : ''}
      </p>
    </div>
  );
}
const Ask = ({ words, does, off, press }: { words: string; does: string; off: boolean; press(): void }): JSX.Element => (
  <div className="gp-ask">
    <p>{words}</p>
    <button type="button" className="press" disabled={off} onClick={press}>
      {does}
    </button>
  </div>
);
function Line({ pay, every }: { pay: Payment; every: Purchase['every'] }): JSX.Element {
  const speech = useSpeech(),
    { say, money } = speech,
    amount = money(sum(pay.amount));
  return (
    <li>
      <span>{speech.date(when(pay.startsAt, every), pay.startsAt)}</span>
      <small>{pay.back !== '0' ? say('{amount} refunded', { amount: money(sum(pay.back)) }) : paymentSays(pay, speech)}</small>
      <b>
        {pay.transaction?.url ? (
          <a href={pay.transaction.url} rel="noreferrer">
            {amount}
          </a>
        ) : (
          amount
        )}
      </b>
    </li>
  );
}

interface Step {
  readonly name: string;
  readonly says: string;
  /** `soon`: there, and the network could still take it back. */
  readonly is: 'done' | 'soon' | 'now' | 'later';
}
/** The same few steps before and after: first what will happen, then how far it is. */
function stepsOf(page: Sold, { bought, months, place, invited, sends, unsent }: StepsProps, speech: Speech): readonly Step[] {
  const { say, money } = speech,
    name = who(page.leader.handle, speech),
    price = money(sum(bought?.amount ?? page.amount)),
    first = bought?.payments[0],
    day = (bought ?? place)?.payments[0]?.startsAt,
    onDay = day !== undefined && Date.parse(day) > Date.now(),
    arrived = first !== undefined && (first.state === 'arrived' || first.state === 'paid'),
    isIn = bought?.seat?.state === 'in' || (bought !== null && bought.seat === null),
    waits = bought?.state === 'to_fund',
    // Free days need no money yet, so nothing has come by then.
    sent =
      bought !== null &&
      !waits &&
      (bought.payments.some((x) => ['arrived', 'paid', 'sending'].includes(x.state)) || bought.address?.misses === '0'),
    at = (done: boolean, ready: boolean): Step['is'] => (done ? 'done' : bought !== null && !waits && ready ? 'now' : 'later'),
    free = page.freeDays > 0;
  const signed: Step = sends
      ? {
          name: 'Send from your exchange',
          says: sent ? 'Received.' : 'To your personal address. It can only pay for this.',
          is: sent ? 'done' : 'now',
        }
      : {
          name: say('Approve in your wallet'),
          says:
            bought !== null
              ? say('Approved.')
              : months === 1
                ? say('At most {amount}, and nothing else. No charge yet.', { amount: money(sum(page.amount)) })
                : `${most(page, months)}, and nothing else. No charge yet.`,
          is: bought === null ? 'now' : 'done',
        },
    paid: Step = {
      name: say('{amount} to {name}', { amount: price, name }),
      says:
        arrived && first
          ? `${paymentSays(first, speech)}, ${speech.date(when(first.startsAt, page.every), first.startsAt)}.`
          : onDay
            ? `On ${when(day, page.every)}, automatically.`
            : invited && day === undefined
              ? 'On your paid-until date, and nothing before it.'
              : page.group && !free
                ? 'Charged when you’ve joined, never before.'
                : free
                  ? 'Automatically, after the free trial.'
                  : say('You both see it within seconds.'),
      is: arrived && first?.state !== 'paid' ? 'soon' : at(arrived, !onDay && (page.group === null || isIn)),
    };
  if (page.sends === 'buyer' && !sends) {
    const out = !unsent && bought?.payments[0]?.why !== 'yours' && sent;
    return [
      signed,
      {
        name: say('Send it from your wallet'),
        says: out ? say('Sent.') : say('Your wallet asks a second time, because it pays the network fee.'),
        is: out ? 'done' : at(false, true),
      },
      {
        ...paid,
        says: arrived ? paid.says : say('You both see it within seconds. It’s called paid once nobody can undo it.'),
        is: out ? paid.is : 'later',
      },
    ];
  }
  if (page.kind !== 'member' || page.every === null) return [signed, paid];
  const joins: Step[] = page.group
    ? [
        {
          name: `Join ${page.group.title ?? 'the group'}`,
          says:
            page.group.chat === 'discord'
              ? 'Authorize in Discord, and the group’s bot lets you in.'
              : `Identify yourself to the group’s bot on ${CHAT[page.group.chat]}, and it lets you in.`,
          is: at(isIn, true),
        },
      ]
    : [];
  // Stopped: nothing comes after it any more, and what hadn't come by then doesn't either.
  if (bought?.state === 'ends') return [signed, ...joins, ...(arrived ? [paid] : [])];
  return [
    signed,
    ...joins,
    paid,
    {
      name:
        bought?.next && bought.next.at !== day
          ? `${sum(bought.next.amount)} on ${when(bought.next.at, page.every)}`
          : `${price} for ${NEXT[page.every]}`,
      says: sends
        ? 'Taken from your address, never more than you authorized. If funds are missing, we tell you and you keep access for a while.'
        : 'Taken from your wallet, never more than you authorized. If funds are missing, we tell you and you keep access for a while.',
      is: 'later',
    },
    {
      name: 'Cancel anytime',
      says: page.group
        ? 'On this page or by leaving the group. You keep access for the time you paid for.'
        : 'On this page. You keep access for the time you paid for.',
      is: 'later',
    },
  ];
}
interface StepsProps {
  readonly bought: Purchase | null;
  readonly months: number;
  /** The place that is kept for them, as they read it before they sign. */
  readonly place: Purchase | null;
  /** They came by a link of their own, and which day it is stands in that place. */
  readonly invited: boolean;
  /** From an exchange. */
  readonly sends: boolean;
  /** They signed it, and their wallet hasn't sent it. */
  readonly unsent: boolean;
}
function Steps({ page, ...how }: StepsProps & { page: Sold }): JSX.Element {
  const speech = useSpeech();
  return (
    <Pane className="gp-steps" r={12}>
      <h2>{speech.say('How it works')}</h2>
      <ol>
        {stepsOf(page, how, speech).map((s) => (
          <li key={s.name} data-is={s.is}>
            <b>{s.name}</b>
            <small>{s.says}</small>
          </li>
        ))}
      </ol>
    </Pane>
  );
}
