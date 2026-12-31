/** The page behind a link. Whoever opens it sees who is paid, how much and when, pays from a wallet of their own, and gets into the group. No account. */
import type { Arrived, Page as Sold, Payment, Purchase } from '@intafaced/get-paid-contract';
import { FIRST_MINUTES, OPEN_ARRIVE } from '@intafaced/get-paid-contract';
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { NO_YES, takeBack, toRoom } from '../get-paid/back';
import { ChatWindow } from '../get-paid/chat';
import {
  askStop,
  CHAT,
  counted,
  dayOf,
  firstOf,
  isShort,
  most,
  NEXT,
  nextSays,
  isChecking,
  paymentSays,
  PER,
  seatSays,
  SHUT,
  standing,
  sum,
  total,
  when,
  who,
} from '../get-paid/words';
import { Trades } from '../get-paid/trades';
import { Pane, Pool } from '../ui/glass/pool';
import { ask } from './calls';
import { Fund, isEnough, Left, TopUp } from './from-exchange';
import { codeOf, inOurApp, playSum, usePayPage, type PayPage } from './use-page';
import { hasMade, MAY_MAKE } from './wallets';

/** The build says which money it is for (`moneyMode` in deployment/test-banner.mjs), so this stands there before anything is read. */
const Money = (): JSX.Element | null =>
  import.meta.env['VITE_MONEY'] === 'real' ? null : <p className="gp-money">Test money. No real dollars move.</p>;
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
            <h1>{came === null ? 'Opening the door' : done ? 'Back from Discord' : 'That didn’t work'}</h1>
            <p role="status">{done?.says ?? (typeof came === 'string' ? came : ' ')}</p>
            {done?.link ? (
              <a className="press" href={done.link}>
                Open Discord
              </a>
            ) : null}
            {done?.code ? (
              <a className="press quiet" href={`/pay/${done.code}`}>
                What you pay for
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
    // What somebody bought says itself how much of it is free.
    page =
      its !== null && bought !== null && !['over', 'to_sign'].includes(bought.state) ? { ...its, freeDays: bought.freeDays ?? 0 } : its,
    [chat, open] = useState<string | null>(null),
    [picked, pick] = useState(AT_FIRST),
    months = page?.kind === 'member' ? Math.min(picked, page.months) : 1,
    member = bought !== null && !['over', 'to_sign'].includes(bought.state);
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
    if (its) document.title = `${its.title}, ${sum(its.amount)}${its.every ? ` ${PER[its.every]}` : ''}`;
  }, [its]);
  return (
    <Pool calm={0.8}>
      <div ref={top} className="glass surfaceControls gp-page" data-rolls="">
        <header>
          <img src="/brand/lockup-topbar.svg" alt="INTAFACED" height="20" />
          <a href="/my/get-paid">Get paid like this</a>
        </header>
        {nothing ? (
          <Alone title="This link leads nowhere">Ask whoever sent it for a new one. Nothing was charged.</Alone>
        ) : page === null ? (
          <Alone title={unread === null ? 'Opening' : 'We can’t open this right now'}>{unread ?? ' '}</Alone>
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
            {page.shut !== null && bought === null ? null : (
              <Steps
                page={page}
                bought={member ? bought : null}
                months={months}
                place={p.now.place?.purchase ?? null}
                invited={p.now.invited}
                sends={member && bought.address ? true : p.now.payer?.made !== undefined}
              />
            )}
          </main>
        )}
      </div>
    </Pool>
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
    name = who(leader.handle);
  return (
    <Pane className="gp-what" r={12}>
      <div className="gp-who">
        <i aria-hidden>{(page.shop ?? leader.handle ?? '?').replace(/^@/, '').slice(0, 1).toUpperCase()}</i>
        <div>
          <b>{page.shop ?? name}</b>
          <small>
            {/* A shop is called whatever its owner writes. Who that is stands beside it. */}
            {page.shop === null ? 'Gets' : `${name} gets`} paid here since {dayOf(leader.since)}
          </small>
        </div>
      </div>
      <h1>{page.title}</h1>
      <p className="gp-price">
        <strong>{sum(bought?.amount ?? page.amount)}</strong>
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
            {invoice.number} for {invoice.to}. Pay by {dayOf(invoice.dueAt)}.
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
          <Fact name="Can be paid until">{when(page.dueAt)}</Fact>
        ) : null}
        {group ? <Fact name="You get into">{`${group.title ?? 'The group'}, on ${CHAT[group.chat]}`}</Fact> : null}
        {page.freeDays > 0 ? <Fact name="Free at first">{`${page.freeDays} ${page.freeDays === 1 ? 'day' : 'days'}`}</Fact> : null}
        <Fact name="Paid in">{`${page.network.coin}, on ${page.network.name}`}</Fact>
        <Fact name="Network fee">None. INTAFACED pays it</Fact>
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
    member = page.kind === 'member';
  if (page.shut !== null) {
    const [title, why] = SHUT[page.shut];
    return (
      <>
        <h2>{title}</h2>
        <p>{why}</p>
      </>
    );
  }
  if (payer === null)
    return (
      <>
        <h2>{invited ? 'Your place is kept' : was !== null ? 'Come back' : 'Choose how you pay'}</h2>
        <p>
          {invited
            ? `${who(page.leader.handle)} has brought you along. Open your wallet, and you see the day of your first payment before you sign anything.`
            : was !== null
              ? standing(was)
              : 'You need no account. You see what you sign, and nothing leaves before that.'}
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
              {doing ?? `Use a wallet made here, with ${sum(playSum(page))} in it`}
            </button>
          ) : null}
          {page.practice && MAY_MAKE && !invited && page.kind !== 'sale' ? (
            <button type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.byAddress()}>
              Pay from an exchange
            </button>
          ) : null}
          <button type="button" className="press quiet" onClick={() => location.assign(inOurApp(page.code))}>
            Pay with your INTAFACED account
          </button>
        </div>
        {wallets.length === 0 ? (
          <p className="note">
            On a phone, open this page in the browser of your wallet. On a laptop, your wallet shows up here once it is installed.
          </p>
        ) : null}
        <p className="note">Bought it on another device? The wallet you paid with opens it here.</p>
        <No words={no} />
      </>
    );
  const from = (
    <button type="button" className="gp-payer" disabled={doing !== null} onClick={p.leave}>
      <span>
        {payer.made ? 'From an exchange' : payer.name} {payer.made ? null : <small>{short(payer.address)}</small>}
      </span>
      <u>Change</u>
    </button>
  );
  if (invited && place === null)
    return (
      <>
        <h2>{used ? 'This place is taken' : 'Your place is kept'}</h2>
        {from}
        {used ? null : (
          <button type="button" className="m-go" disabled={doing !== null} onClick={() => void p.seePlace()}>
            {doing ?? 'See your place'}
          </button>
        )}
        <No words={no} />
        {no === null ? null : (
          <button type="button" className="press quiet" disabled={doing !== null} onClick={p.asNew}>
            Join as somebody new
          </button>
        )}
      </>
    );
  return (
    <>
      <h2>{member ? `Join ${page.group?.title ?? page.title}` : `Pay ${sum(page.amount)}`}</h2>
      {from}
      {place ? <p className="gp-first">{firstOf(place.purchase)}</p> : null}
      {page.kind === 'sale' || place ? null : (
        <label className="gp-field">
          <span>{member ? 'Your name there' : 'Your name'}</span>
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
            <span>Sign for</span>
            <div className="m-mini" role="group" aria-label="For how long you sign">
              {SOME.filter((n) => n <= page.months).map((n) => (
                <button key={n} type="button" aria-pressed={n === months} disabled={doing !== null} onClick={() => pick(n)}>
                  {n === 1 ? counted[page.every!](1) : n}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
      <p className="gp-most">
        <b>{most(page, months)}</b>
        {page.every === null
          ? null
          : months === 1
            ? ` Before ${NEXT[page.every]} we ask you here, and without your yes it ends.`
            : `, one ${PER[page.every].replace(/^a /, 'each ')}. Each stays ${payer.made ? 'at your address' : 'in your wallet'} until its day, and you can stop before any of them.`}
      </p>
      <button type="button" className="m-go" disabled={doing !== null} onClick={() => void p.buy({ months, name })}>
        {doing ??
          (payer.made
            ? was?.address && isEnough(was.address, page)
              ? `Pay ${sum(page.amount)} with it`
              : 'Show me the address'
            : member
              ? 'Sign and join'
              : `Pay ${sum(page.amount)}`)}
      </button>
      {payer.made ? (
        <p className="note">
          You get an address of your own for this. What you send there can buy only this, and what is too much stays yours.
        </p>
      ) : (
        <button type="button" className="gp-was" disabled={doing !== null} onClick={() => void p.find()}>
          I bought this already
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
    [sure, ask] = useState(false),
    taken = bought.payments.filter(isBack),
    loose = taken.some((x) => x.state === 'stopping'),
    entry = seat !== null && seat.door !== null && seat.state !== 'in',
    [first] = bought.payments,
    lacks = bought.payments.some(isShort);
  const title =
    bought.state === 'on'
      ? seat === null || seat.state === 'in'
        ? bought.kind === 'member'
          ? 'You’re in'
          : first?.final
            ? 'Paid'
            : 'Arrived'
        : seatSays[seat.state]
      : bought.state === 'door'
        ? 'One step left'
        : bought.state === 'short'
          ? asks === 'cheaper'
            ? 'It costs less now'
            : 'This one isn’t paid'
          : bought.state === 'ends'
            ? 'Stopped'
            : bought.state === 'paused'
              ? isChecking(bought)
                ? 'Still being checked'
                : 'Paused'
              : bought.state === 'going'
                ? lacks
                  ? 'Not paid yet'
                  : 'On its way'
                : 'We can’t see it right now';
  return (
    <>
      <h2>{title}</h2>
      <p>{standing(bought)}</p>
      {bought.address ? (
        <TopUp p={p} page={page} bought={bought} address={bought.address} />
      ) : bought.state === 'short' && lacks ? (
        <p className="note">
          Put {sum(bought.amount)} into {payer ? short(payer.address) : 'the wallet you paid with'}, and it goes by itself.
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
          words="Pay it now to stay in."
          does={`Pay ${sum(bought.amount)} now`}
          off={doing !== null || payer === null}
          press={() => void p.renew(1)}
        />
      ) : asks === 'cheaper' ? (
        <Ask
          words={`It costs less now: ${sum(bought.amount)}. Sign the lower price for what you signed before, and the higher one is never taken. Nothing is added.`}
          does="Sign the lower price"
          off={doing !== null || payer === null}
          press={() => void p.renew(AT_FIRST)}
        />
      ) : asks === 'again' ? (
        <Ask
          words={`Your last signed payment is near. Without a new one it ends by itself. ${most(bought, AT_FIRST)}.`}
          does="Sign the next ones"
          off={doing !== null || payer === null}
          press={() => void p.renew(AT_FIRST)}
        />
      ) : asks === 'stop' ? (
        <Ask words="You left the group, so nothing new is charged." does="Stay a member" off={doing !== null} press={() => void p.stay()} />
      ) : null}
      {payer === null && (asks === 'skipped' || asks === 'cheaper' || asks === 'again' || loose) ? (
        <div className="gp-wallets">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="press quiet" disabled={doing !== null} onClick={() => void p.choose(w)}>
              Open {w.info.name}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="gp-pays">
        {bought.payments
          .filter((x) => !['to_sign', 'planned'].includes(x.state) && !isBack(x))
          .slice(-4)
          .map((x) => (
            <Line key={x.id} pay={x} every={bought.every} />
          ))}
        {taken.length > 0 ? (
          <li>
            <span>{taken.length === 1 ? 'One more' : `${taken.length} more`}</span>
            <small>{taken.every((x) => x.state === 'stopped') ? 'Never left, and never will' : 'Being taken back'}</small>
            <b>{sum(total(taken.map((x) => x.amount)))}</b>
          </li>
        ) : null}
        {bought.next ? (
          <li>
            <span>{when(bought.next.at, bought.every)}</span>
            <small>{nextSays(bought)}</small>
            <b>{sum(bought.next.amount)}</b>
          </li>
        ) : null}
      </ul>
      {bought.kind !== 'member' && bought.state === 'on' && first?.final ? (
        <p className="note">
          Receipt <code>{first.id}</code>
        </p>
      ) : null}
      {can.includes('stop') && bought.kind === 'member' ? (
        sure ? (
          <div className="gp-sure">
            <p>{askStop(bought)}</p>
            <button type="button" className="press quiet" onClick={() => ask(false)}>
              Stay
            </button>
            <button type="button" className="press down" disabled={doing !== null} onClick={() => void p.stop().then(() => ask(false))}>
              {doing ?? 'Stop it'}
            </button>
          </div>
        ) : (
          <button type="button" className="press quiet" onClick={() => ask(true)}>
            Stop
          </button>
        )
      ) : null}
      {bought.kind === 'once' && bought.state === 'on' ? (
        <button type="button" className="press quiet" onClick={p.again}>
          Buy it again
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
    [said, say] = useState<string | null>(null);
  if (own === null) return null;
  const pays = p.now.signer !== null;
  const copy = () =>
      navigator.clipboard.writeText(own.link).then(
        () => (say('Copied'), p.keptIt()),
        () => say(own.link),
      ),
    button = (loud: boolean) => (
      <button type="button" className={loud ? 'press' : 'press quiet'} onClick={() => void copy()}>
        {said === 'Copied' ? 'Copied' : 'Copy your private link'}
      </button>
    ),
    shown = said !== null && said !== 'Copied' ? <code>{said}</code> : null;
  if (!own.kept)
    return (
      <div className="gp-ask">
        <p>
          <b>{stops ? 'Keep this link to see or stop it.' : 'Keep this link to see it again.'}</b> You have no account here, so without it
          only this browser can{group ? '. Leaving the group stops the payments too.' : '.'}
          {pays ? ' It opens the address you paid from too, so keep it like money.' : null}
        </p>
        {button(true)}
        {shown}
        <button type="button" className="press quiet" onClick={p.keptIt}>
          Not now
        </button>
      </div>
    );
  return (
    <div className="gp-else">
      <div>
        {button(false)}
        {pays ? null : (
          <button type="button" className="press quiet" disabled={p.now.doing !== null} onClick={() => void p.anew().then(() => say(null))}>
            Make a new one
          </button>
        )}
      </div>
      {shown}
      <p className="note">
        It opens this on any device{stops ? ', to see it or to stop it' : ''}.{' '}
        {pays
          ? 'Whoever has it can also send on what is at your address, so keep it like money.'
          : 'Whoever has it can do the same, but nobody can pay with it. A new one ends the old one.'}
        {stops && group ? ' Leaving the group stops the payments too.' : ''}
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
const Line = ({ pay, every }: { pay: Payment; every: Purchase['every'] }): JSX.Element => (
  <li>
    <span>{when(pay.startsAt, every)}</span>
    <small>{pay.back !== '0' ? `${sum(pay.back)} came back` : paymentSays(pay)}</small>
    <b>
      {pay.transaction?.url ? (
        <a href={pay.transaction.url} rel="noreferrer">
          {sum(pay.amount)}
        </a>
      ) : (
        sum(pay.amount)
      )}
    </b>
  </li>
);

interface Step {
  readonly name: string;
  readonly says: string;
  /** `soon`: there, and the network could still take it back. */
  readonly is: 'done' | 'soon' | 'now' | 'later';
}
/** The same few steps before and after: first what will happen, then how far it is. */
function stepsOf(page: Sold, { bought, months, place, invited, sends }: StepsProps): readonly Step[] {
  const name = who(page.leader.handle),
    price = sum(bought?.amount ?? page.amount),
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
          name: 'You send it from your exchange',
          says: sent ? 'It has arrived.' : 'To an address made for you. It can pay for this and nothing else.',
          is: sent ? 'done' : 'now',
        }
      : {
          name: 'You sign',
          says:
            bought === null
              ? `Nothing leaves yet. ${most(page, months).replace(/, once\.$/, '')} can be taken by it, and nothing else.`
              : 'Your wallet said yes to exactly this.',
          is: bought === null ? 'now' : 'done',
        },
    paid: Step = {
      name: `${price} goes to ${name}`,
      says:
        arrived && first
          ? `${paymentSays(first)}, ${when(first.startsAt, page.every)}.`
          : onDay
            ? `On ${when(day, page.every)}, by itself.`
            : invited && day === undefined
              ? 'On the day until which you have paid, and nothing before it.'
              : page.group && !free
                ? 'The moment you are in, and never before.'
                : free
                  ? 'After the free days, by itself.'
                  : 'You both see it within seconds.',
      is: arrived && first?.state !== 'paid' ? 'soon' : at(arrived, !onDay && (page.group === null || isIn)),
    };
  if (page.kind !== 'member' || page.every === null) return [signed, paid];
  const joins: Step[] = page.group
    ? [
        {
          name: `You join ${page.group.title ?? 'the group'}`,
          says:
            page.group.chat === 'discord'
              ? 'You say yes in Discord, and the group’s bot lets you in.'
              : `The group’s bot on ${CHAT[page.group.chat]} asks who you are and lets you in.`,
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
        ? 'By itself out of your address, and never more than you signed. If it isn’t there by then you are told, and you stay in for a while.'
        : 'By itself, and never more than you signed. If your wallet is short you are told, and you stay in for a while.',
      is: 'later',
    },
    {
      name: 'Stop whenever you like',
      says: page.group
        ? 'Right here, or by leaving the group. You keep the time you paid for.'
        : 'Right here. You keep the time you paid for.',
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
}
const Steps = ({ page, ...how }: StepsProps & { page: Sold }): JSX.Element => (
  <Pane className="gp-steps" r={12}>
    <h2>What happens</h2>
    <ol>
      {stepsOf(page, how).map((s) => (
        <li key={s.name} data-is={s.is}>
          <b>{s.name}</b>
          <small>{s.says}</small>
        </li>
      ))}
    </ol>
  </Pane>
);
