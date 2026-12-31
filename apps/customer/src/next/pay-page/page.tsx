/** The page behind a link. Whoever opens it sees who is paid, how much and when, pays from a wallet of their own, and gets into the group. No account. */
import type { Page as Sold, Payment, Purchase } from '@intafaced/get-paid-contract';
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { ChatWindow } from '../get-paid/chat';
import { CHAT, counted, dayOf, NEXT, paymentSays, PER, seatSays, standing, sum, when, who } from '../get-paid/words';
import { Pane, Pool } from '../ui/glass/pool';
import { codeOf, playSum, usePayPage, type PayPage } from './use-page';
import { hasMade } from './wallets';

export function PayPage(): JSX.Element {
  const p = usePayPage(codeOf(location.pathname)),
    { page, nothing, unread, bought } = p.now,
    [chat, open] = useState<string | null>(null),
    member = bought !== null && !['over', 'to_sign'].includes(bought.state);
  // The wallet this page made needs nobody to open it.
  const { choose } = p,
    comes = member && p.now.payer === null && page?.practice === true && hasMade();
  useEffect(() => {
    if (comes) void choose(null);
  }, [comes, choose]);
  useEffect(() => {
    if (page) document.title = `${page.title}, ${sum(page.amount)}${page.every ? ` ${PER[page.every]}` : ''}`;
  }, [page]);
  return (
    <Pool calm={0.8}>
      <div className="glass surfaceControls gp-page" data-rolls="">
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
              ) : member ? (
                <Mine p={p} page={page} bought={bought} open={open} />
              ) : (
                <Buy p={p} page={page} was={bought} />
              )}
            </Pane>
            {page.shut !== null && bought === null ? null : <Steps page={page} bought={member ? bought : null} />}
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
    </Pane>
  </main>
);

function What({ page, bought }: { page: Sold; bought: Purchase | null }): JSX.Element {
  const { leader, group, invoice } = page,
    name = who(leader.handle);
  return (
    <Pane className="gp-what" r={12}>
      <div className="gp-who">
        <i aria-hidden>{(leader.handle ?? '?').replace(/^@/, '').slice(0, 1).toUpperCase()}</i>
        <div>
          <b>{name}</b>
          <small>Gets paid here since {dayOf(leader.since)}</small>
        </div>
      </div>
      {leader.record ? <p className="gp-record">{leader.record}</p> : null}
      <h1>{page.title}</h1>
      <p className="gp-price">
        <strong>{sum(bought?.amount ?? page.amount)}</strong>
        {page.every ? <span>{PER[page.every]}</span> : null}
      </p>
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

const SHUT: Record<NonNullable<Sold['shut']>, readonly [string, string]> = {
  closed: ['Nobody new is taken right now', 'Whoever is a member stays one. Ask the leader when it opens again.'],
  paid: ['This is paid', 'Nothing more is owed here.'],
  overdue: ['The time to pay this has passed', 'Ask whoever sent it for a new one.'],
  door: [
    'The door of the group is stuck',
    'Nobody can be let in, so nobody is charged. The leader knows. This page opens by itself once it works.',
  ],
  service: ['Payments can’t go out right now', 'Nothing is charged. This page goes on by itself once they can.'],
};
/** So many months one signs for at once. A wallet asks for each, so with one's own it is fewer unless more are chosen. */
const SOME = [1, 3, 6, 12] as const;

function Buy({ p, page, was }: { p: PayPage; page: Sold; was: Purchase | null }): JSX.Element {
  const { payer, doing, no, wallets } = p.now,
    [name, call] = useState(''),
    [picked, pick] = useState<number | null>(null),
    months = picked ?? (payer?.asks === false ? 12 : 3),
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
        <h2>{was === null ? 'Pay from your own wallet' : 'Come back'}</h2>
        <p>{was === null ? 'You need no account. You see what you sign, and nothing leaves before that.' : standing(was)}</p>
        <div className="gp-wallets">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="press" disabled={doing !== null} onClick={() => void p.choose(w)}>
              {w.info.icon ? <img src={w.info.icon} alt="" width="18" height="18" /> : null}
              {w.info.name}
            </button>
          ))}
          {page.practice ? (
            <button
              type="button"
              className={`press${wallets.length > 0 ? ' quiet' : ''}`}
              disabled={doing !== null}
              onClick={() => void p.choose(null)}
            >
              {doing ?? `Use a wallet made here, with ${sum(playSum(page))} in it`}
            </button>
          ) : null}
          <button type="button" className="press quiet" onClick={() => location.assign(`/my/get-paid/buy-${page.code}`)}>
            Pay with your INTAFACED account
          </button>
        </div>
        {wallets.length === 0 ? (
          <p className="note">
            On a phone, open this page in the browser of your wallet. On a laptop, your wallet shows up here once it is installed.
          </p>
        ) : null}
        <No words={no} />
      </>
    );
  return (
    <>
      <h2>{member ? `Join ${page.group?.title ?? page.title}` : `Pay ${sum(page.amount)}`}</h2>
      <button type="button" className="gp-payer" disabled={doing !== null} onClick={p.leave}>
        <span>
          {payer.name} <small>{short(payer.address)}</small>
        </span>
        <u>Change</u>
      </button>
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
          <p className="note">
            {months === 1
              ? `One payment. Before ${NEXT[page.every]} we ask you here, and without your yes it ends.`
              : `${months} payments of ${sum(page.amount)}, one ${PER[page.every].replace(/^a /, 'each ')}. Each stays in your wallet until its day, and you can stop before any of them.`}
          </p>
        </>
      ) : null}
      <button type="button" className="m-go" disabled={doing !== null} onClick={() => void p.buy({ months, name })}>
        {doing ?? (member ? 'Sign and join' : `Pay ${sum(page.amount)}`)}
      </button>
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

function Mine({ p, page, bought, open }: { p: PayPage; page: Sold; bought: Purchase; open(door: string): void }): JSX.Element {
  const { payer, doing, no, wallets } = p.now,
    { seat, asks, can } = bought,
    [sure, ask] = useState(false),
    loose = bought.payments.some((x) => x.state === 'stopping'),
    entry = seat !== null && seat.door !== null && seat.state !== 'in';
  const title =
    bought.state === 'on'
      ? seat === null || seat.state === 'in'
        ? bought.kind === 'member'
          ? 'You’re in'
          : 'Paid'
        : seatSays[seat.state]
      : bought.state === 'door'
        ? 'One step left'
        : bought.state === 'short'
          ? 'This one isn’t paid'
          : bought.state === 'ends'
            ? 'Stopped'
            : bought.state === 'going'
              ? 'On its way'
              : 'We can’t see it right now';
  return (
    <>
      <h2>{title}</h2>
      <p>{standing(bought)}</p>
      {bought.state === 'short' ? (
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
      {asks === 'cheaper' ? (
        <Ask
          words={`It costs less now: ${sum(bought.amount)}. Sign the lower price, and the higher one is never taken.`}
          does="Sign the lower price"
          off={doing !== null || payer === null}
          press={() => void p.renew(3)}
        />
      ) : asks === 'again' ? (
        <Ask
          words="Your last signed payment is near. Without a new one it ends by itself."
          does="Sign the next ones"
          off={doing !== null || payer === null}
          press={() => void p.renew(payer?.asks === false ? 12 : 3)}
        />
      ) : asks === 'stop' ? (
        <Ask
          words="You left the group, so nothing more is charged."
          does="Stay a member"
          off={doing !== null}
          press={() => void p.stay()}
        />
      ) : null}
      {payer === null && (asks === 'cheaper' || asks === 'again' || loose) ? (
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
          .filter((x) => x.state !== 'to_sign' && x.state !== 'planned')
          .slice(-4)
          .map((x) => (
            <Line key={x.id} pay={x} every={bought.every} />
          ))}
        {bought.next ? (
          <li>
            <span>{when(bought.next.at, bought.every)}</span>
            <small>Goes by itself</small>
            <b>{sum(bought.next.amount)}</b>
          </li>
        ) : null}
      </ul>
      {can.includes('stop') && bought.kind === 'member' ? (
        sure ? (
          <div className="gp-sure">
            <p>
              {bought.paidUntil === null
                ? 'Nothing is charged, and your place is gone.'
                : `Nothing more is charged. You stay in until ${when(bought.paidUntil, bought.every)}.`}
            </p>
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
      <No words={no} />
    </>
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
    <b>{pay.transaction?.url ? <a href={pay.transaction.url}>{sum(pay.amount)}</a> : sum(pay.amount)}</b>
  </li>
);

interface Step {
  readonly name: string;
  readonly says: string;
  readonly is: 'done' | 'now' | 'later';
}
/** The same few steps before and after: first what will happen, then how far it is. */
function stepsOf(page: Sold, bought: Purchase | null): readonly Step[] {
  const name = who(page.leader.handle),
    price = sum(bought?.amount ?? page.amount),
    first = bought?.payments[0],
    arrived = first !== undefined && (first.state === 'arrived' || first.state === 'paid'),
    isIn = bought?.seat?.state === 'in' || (bought !== null && bought.seat === null),
    at = (done: boolean, ready: boolean): Step['is'] => (done ? 'done' : bought !== null && ready ? 'now' : 'later'),
    free = page.freeDays > 0;
  const signed: Step = {
      name: 'You sign',
      says: bought === null ? 'Nothing leaves your wallet by that.' : 'Your wallet said yes to exactly this.',
      is: bought === null ? 'now' : 'done',
    },
    paid: Step = {
      name: `${price} goes to ${name}`,
      says:
        arrived && first
          ? `${paymentSays(first)}, ${when(first.startsAt, page.every)}.`
          : page.group && !free
            ? 'The moment you are in, and never before.'
            : free
              ? 'After the free days, by itself.'
              : 'You both see it within seconds.',
      is: at(arrived, page.group === null || isIn),
    };
  if (page.kind !== 'member' || page.every === null) return [signed, paid];
  const joins: Step[] = page.group
    ? [{ name: `You join ${page.group.title ?? 'the group'}`, says: 'The doorman asks who you are and opens.', is: at(isIn, true) }]
    : [];
  return [
    signed,
    ...joins,
    paid,
    {
      name: bought?.next ? `${sum(bought.next.amount)} on ${when(bought.next.at, page.every)}` : `${price} for ${NEXT[page.every]}`,
      says: 'By itself, and never more than you signed. If your wallet is short you are told, and you stay in for a while.',
      is: 'later',
    },
    { name: 'Stop whenever you like', says: 'Right here. You keep the time you paid for.', is: 'later' },
  ];
}
const Steps = ({ page, bought }: { page: Sold; bought: Purchase | null }): JSX.Element => (
  <Pane className="gp-steps" r={12}>
    <h2>What happens</h2>
    <ol>
      {stepsOf(page, bought).map((s) => (
        <li key={s.name} data-is={s.is}>
          <b>{s.name}</b>
          <small>{s.says}</small>
        </li>
      ))}
    </ol>
  </Pane>
);
