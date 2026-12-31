/** What somebody buys with their account: the page of a link, and what became of it. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { ChatWindow } from '../../../get-paid/chat.tsx';
import { keepInvite } from '../../../get-paid/invite.ts';
import {
  askStop,
  CHAT,
  counted,
  firstFree,
  firstOf,
  INVITE_USED,
  isBought,
  most,
  NEXT,
  nextSays,
  paymentSays,
  PER,
  seatSays,
  SHUT,
  standing,
  sum,
  when,
  who,
} from '../../../get-paid/words.ts';
import { Trades } from '../../../get-paid/trades.tsx';
import { useLive } from '../../../base/use-live.ts';
import type { Page, Payment, Purchase } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { Letter, Sum } from '../family.tsx';
import { Bring } from '../pay/bring.tsx';
import '../pay/pay.css';
import { No, useGo, useHere } from './kit.tsx';

/** So many months are signed at once unless somebody picks more. */
const AT_FIRST = 3,
  SOME = [1, 3, 6, 12] as const;

/** `invite`: whose place is kept for them, from the link their leader gave them. `months`: so many are picked at first. */
export function Buying({ code, invite, months }: { code: string; invite?: string; months?: number }): JSX.Element {
  const { engine, Box } = useHere(),
    [alone, come] = useState(false),
    now = useLive(engine.page(code)),
    page = known(now),
    mine = known(useLive(engine.morning))?.buys.find(
      (p) => p.code === code && !['over', 'to_sign'].includes(p.state) && p.kind === 'member',
    );
  if (mine) return <Mine purchase={mine} />;
  if (page)
    return (
      <Buy
        key={alone ? 'new' : 'kept'}
        page={page}
        invite={page.kind === 'member' && !alone ? invite : undefined}
        first={months ?? AT_FIRST}
        alone={() => (keepInvite(code, null), come(true))}
      />
    );
  return (
    <div className="gr one">
      <Box>
        <p className="rk-note">{now.is === 'unknown' ? now.why : 'Opening it'}</p>
      </Box>
    </div>
  );
}
/** Said once, and then it stands on the page. */
const FREE_USED = 'next.free_used';
const GONE = ['get_paid.over', 'get_paid.not_found', 'next.differs'];
function Buy({ page: its, invite, first, alone }: { page: Page; invite: string | undefined; first: number; alone(): void }): JSX.Element {
  const { engine, Box, Hold, to, money } = useHere(),
    [picked, pick] = useState(first),
    [opened, open] = useState(() => Date.now()),
    [hadFree, had] = useState(false),
    page = hadFree ? { ...its, freeDays: 0 } : its,
    { busy, no, why, run } = useGo(),
    doing = known(useLive(engine.doing)),
    member = page.kind === 'member',
    months = member ? Math.min(picked, page.months) : 1,
    { leader, group, invoice } = page,
    // Whoever was brought along is no new member, so a link that takes nobody new takes them.
    shut = page.shut === null || (page.shut === 'closed' && invite !== undefined) ? null : SHUT[page.shut],
    [place, keep] = useState<Purchase | null>(null),
    looked = useRef(false),
    look = (): void => {
      if (invite !== undefined)
        void run(() => engine.place(page, { opened, invite })).then((p) => {
          if (p === null) return;
          if (isBought(p)) to(`mine-${p.id}`);
          else keep(p);
        });
    };
  // They see the day of their first payment before they are asked for anything. Making the place ready signs nothing and lets nobody in.
  useEffect(() => {
    if (invite === undefined || shut !== null || looked.current) return;
    looked.current = true;
    look();
  });
  return (
    <div className="gr one">
      <Box className="gr-main">
        <header className="gr-from">
          <Letter of={page.shop ?? leader.handle ?? '?'} />
          <span>
            <b>{page.shop ?? who(leader.handle)}</b>
            <small>
              {page.shop === null ? 'Gets' : `${who(leader.handle)} gets`} paid here since {when(leader.since)}
            </small>
          </span>
        </header>
        <div className="gr-sum">
          <h2>{page.title}</h2>
          <Sum>{sum(page.amount)}</Sum>
          <p className="rk-note">
            {page.every ? PER[page.every] : 'once'}
            {invite === undefined ? firstFree(page.freeDays) : ''}
            {group ? `. You get into ${group.title ?? 'the group'} on ${CHAT[group.chat]}.` : ''}
          </p>
        </div>
        {invoice ? (
          <dl className="gr-facts">
            {invoice.lines.map((l, i) => (
              <div key={`${i} ${l.words}`}>
                <dt>{l.words}</dt>
                <dd>{l.count === 1 ? sum(l.each) : `${l.count} × ${sum(l.each)}`}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {leader.trading ? <Trades trading={leader.trading} /> : null}
        {shut ? (
          <p className="rk-note">
            <b>{shut[0]}.</b> {shut[1]}
          </p>
        ) : invite !== undefined && place === null ? (
          <>
            <p className="rk-note">{no === null ? `${who(leader.handle)} keeps a place for you. Looking for its day.` : null}</p>
            {no === null || no === INVITE_USED ? null : (
              <button type="button" className="press" disabled={busy} onClick={look}>
                Look again
              </button>
            )}
            {no === null ? null : (
              <button type="button" className="press quiet" disabled={busy} onClick={alone}>
                Join as somebody new
              </button>
            )}
          </>
        ) : (
          <>
            {place ? <p className="gr-first">{firstOf(place)}</p> : null}
            {member && page.every ? (
              <div className="chips rk-chips" role="group" aria-label="For how long you sign">
                {SOME.filter((n) => n <= page.months).map((n) => (
                  <button key={n} type="button" aria-pressed={n === months} disabled={busy} onClick={() => pick(n)}>
                    {counted[page.every!](n)}
                  </button>
                ))}
              </div>
            ) : null}
            <p className="rk-note">
              <b>{most(page, months)}</b>
              {page.every === null
                ? ''
                : months === 1
                  ? ` Before ${NEXT[page.every]} we ask you here.`
                  : ', each on its day. Until then it stays in your wallet, and you can stop before any of them.'}
            </p>
            <Hold
              off={busy}
              go={() =>
                void run(async () => {
                  const begins = Date.parse(place?.payments[0]?.startsAt ?? ''),
                    is = await engine.buy(page, invite === undefined ? { months, opened } : { months, opened, invite, begins });
                  if ('refused' in is && is.refused === FREE_USED) had(true);
                  // What stood here can't be signed any more, so it is made ready anew before they press again.
                  if ('refused' in is && GONE.includes(is.refused)) {
                    keep(null);
                    open(Date.now());
                  }
                  return is;
                }).then((p) => {
                  if (p === null) return;
                  keepInvite(page.code, null);
                  to(`mine-${p.id}`);
                })
              }
            >
              {busy ? (doing ?? 'One moment') : member ? 'Hold to join' : `Hold to pay ${sum(page.amount)}`}
            </Hold>
          </>
        )}
        <No words={no} />
        {why === 'get_paid.not_enough' ? <Bring goes={money} /> : null}
      </Box>
    </div>
  );
}

/** Signed once, and stopped before it left. */
const NEVER_LEFT = ['to_sign', 'planned', 'stopping', 'stopped', 'missed'];
/** Except for what they have to know about: it can still arrive after their stop, or it was free. */
const isShown = ({ state, why }: Payment): boolean => !NEVER_LEFT.includes(state) || why === 'sent' || why === 'ours' || why === 'frozen';
export function Mine({ purchase: p }: { purchase: Purchase }): JSX.Element {
  const { engine, Box, to } = useHere(),
    { busy, no, run } = useGo(),
    doing = known(useLive(engine.doing)),
    practice = known(useLive(engine.morning))?.practice ?? false,
    [sure, ask] = useState(false),
    [chat, enter] = useState<string | null>(null),
    { seat, asks } = p,
    stops = p.can.includes('stop') && p.kind === 'member',
    door = seat !== null && seat.state !== 'in' ? seat.door : null,
    button = (words: string, work: () => void, loud = true): JSX.Element => (
      <button type="button" className={loud ? 'press' : 'press quiet'} disabled={busy} onClick={work}>
        {busy ? (doing ?? 'One moment') : words}
      </button>
    );
  if (chat !== null)
    return (
      <div className="gr one">
        <Box className="gr-chat">
          <ChatWindow
            call={async (what) => {
              const said = await engine.practice.chat(chat, what);
              return 'done' in said ? said.done : { no: said.words };
            }}
            moved={() => undefined}
            close={() => enter(null)}
          />
        </Box>
      </div>
    );
  return (
    <div className="gr two">
      <div className="gr-col">
        <Box className="gr-main">
          <header className="gr-top">
            <button type="button" className="m-copy" onClick={() => to('')}>
              ← Get paid
            </button>
          </header>
          <div className="gr-sum">
            <h2>{p.title}</h2>
            <Sum>{sum(p.amount)}</Sum>
            <p className="rk-note">
              {p.every ? PER[p.every] : 'once'}, to {who(p.leader.handle)}
            </p>
          </div>
          <p>{standing(p)}</p>
          {seat !== null && door !== null ? (
            <>
              <p className="rk-note">{seatSays[seat.state]}</p>
              {button(`Open ${CHAT[seat.chat]}`, () => (practice ? enter(door) : window.open(door, '_blank', 'noopener')))}
              {p.can.includes('door')
                ? button(`Use another ${CHAT[seat.chat]} account`, () => void run(() => engine.newDoor(p)), false)
                : null}
            </>
          ) : null}
          {asks === 'skipped' ? (
            button(`Pay ${sum(p.amount)} now`, () => void run(() => engine.renew(p, 1)))
          ) : asks === 'cheaper' ? (
            <>
              <p className="rk-note">
                It costs less now. Sign the lower price for what you signed before, and the higher one is never taken.
              </p>
              {button('Sign the lower price', () => void run(() => engine.renew(p, AT_FIRST)))}
            </>
          ) : asks === 'again' ? (
            <>
              <p className="rk-note">Your last signed payment is near. Without a new one it ends by itself. {most(p, AT_FIRST)}.</p>
              {button('Sign the next ones', () => void run(() => engine.renew(p, AT_FIRST)))}
            </>
          ) : asks === 'stop' ? (
            <>
              <p className="rk-note">You left the group, so nothing new is charged.</p>
              {button('Stay a member', () => void run(() => engine.stay(p)))}
            </>
          ) : null}
          {!stops ? null : sure ? (
            <>
              <p className="rk-note">{askStop(p)}</p>
              <div className="gr-does">
                {button('Stay', () => ask(false), false)}
                {button('Stop it', () => void run(() => engine.stop(p)).then(() => ask(false)))}
              </div>
            </>
          ) : (
            button('Stop', () => ask(true), false)
          )}
          <No words={no} />
        </Box>
      </div>
      <div className="gr-col">
        <Box title="Payments" className="gr-list">
          {p.payments
            .filter(isShown)
            .toReversed()
            .map((x) => (
              <div key={x.id} className="gr-row">
                <span>
                  <b>{when(x.startsAt, p.every)}</b>
                  <small>{x.back === '0' ? paymentSays(x) : `${sum(x.back)} came back`}</small>
                </span>
                <span className="much">
                  <b className={x.back === x.amount || x.why === 'ours' ? 'none' : ''}>{sum(x.amount)}</b>
                </span>
              </div>
            ))}
          {p.next ? (
            <div className="gr-row">
              <span>
                <b className="dim">{when(p.next.at, p.every)}</b>
                <small>{nextSays(p)}</small>
              </span>
              <span className="much">
                <b className="dim">{sum(p.next.amount)}</b>
              </span>
            </div>
          ) : (
            <p className="rk-note">Nothing more goes by itself.</p>
          )}
        </Box>
      </div>
    </div>
  );
}
