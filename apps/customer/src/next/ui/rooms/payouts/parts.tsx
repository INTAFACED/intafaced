/** The payout desk on both sizes: opening it, the second person, a new list, and one payout until it is paid. */
import { useCallback, useState, useSyncExternalStore, type FormEvent, type JSX, type ReactNode } from 'react';
import { dayDate } from '../../../../shared/time.ts';
import { noBetter } from '../../../base/cents.ts';
import { add, cmp } from '../../../base/dec.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { fromWhen } from '../../../base/from-when.ts';
import { raiseSays } from '../../../base/raise.ts';
import { useLive } from '../../../base/use-live.ts';
import type { DeskRoom, Invitation, Payouts, PayoutsPart, RoomDesk, RoomPayout, RoomSummary } from '../../../plug/rooms/payouts.ts';
import { Sign, useKnown, usePlug } from '../../columns/kit.tsx';
import { FROZEN } from '../../pay/words.ts';
import { WhichNumber } from '../../columns/which-number.tsx';
import { brief, Letter, ReceiptNo, Sum, useAsked, useOne } from '../family.tsx';
import { Copy } from '../get-paid/kit.tsx';
import { limitNo, RaiseLimit } from '../pay/pay-from.tsx';
import { Top } from '../pay/shop-top.tsx';
import type { HoldOf } from '../pay/shop-pay.tsx';
import { canBeTwo, changedList, listOf, oneForm, withHeading } from './list.ts';
import { exact, heldSays, isMoving, nowSays, peopleSays, short, stateSays, TELLS, twoSays } from './words.ts';
import '../pay/pay.css';
import { OpenSigner, useSigner } from './which-wallet.tsx';
import './payouts.css';

export const useSignedIn = ({ owner }: PayoutsPart): string | null => useSyncExternalStore(owner.watch, owner.read, owner.read);
export function useRoom(engine: PayoutsPart) {
  const now = useLive(engine.now);
  return { room: 'value' in now ? now.value : null, unread: now.is === 'unknown' ? now.why : null, old: now.is === 'old' };
}
type One = ReturnType<typeof useOne>;
/** Throws the words of a no, so that they stand where somebody pressed. */
async function sure<T>(work: Promise<Payouts<T>>): Promise<T> {
  const one = await work;
  if ('refused' in one) throw new Error(one.words);
  return one.is;
}
/** Its people, each with whether the service has read the amount. */
const linesOf = (of: RoomPayout) =>
  of.lines.map((one) => ({ ...one, isRead: of.problems.some((p) => p.line === one.line && p.isTooFine === true) }));
/** Reads the amounts of a list that was just taken in, where the list itself shows how it writes them. What it leaves open is asked on the payout's page. */
async function inOneForm(engine: PayoutsPart, of: RoomPayout): Promise<RoomPayout> {
  const { lines } = oneForm(linesOf(of));
  if (of.state !== 'draft' || lines.every((one, i) => one.isRead || one.amount === of.lines[i]!.amount)) return of;
  return sure(engine.change(of, changedList(listOf(lines))));
}
const NAME = /^\s*@?[a-z0-9_]{3,32}\s*$/i;
const Bad = ({ one }: { one: One }): JSX.Element | null =>
  one.bad ? (
    <p className="rk-warn po-bad" role="alert">
      {one.bad}
    </p>
  ) : null;
const Row = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
const Line = ({ label, ...input }: { label: string } & JSX.IntrinsicElements['input']): JSX.Element => (
  <label className="po-line">
    <span>{label}</span>
    <span className="rk-field">
      <input autoComplete="off" spellCheck={false} {...input} />
    </span>
  </label>
);

/** The firm's name, who approves, done. */
export function OpenDesk({ engine, limits }: { engine: PayoutsPart; limits: DeskRoom['limits'] }): JSX.Element {
  const [name, call] = useState(''),
    [approver, ask] = useState(''),
    one = useOne(),
    wrong = approver.trim() !== '' && !NAME.test(approver),
    off = !!one.busy || !name.trim() || wrong,
    two = twoSays(limits);
  const go = (e: FormEvent): void => {
    e.preventDefault();
    if (!off) void one.run('open', async () => sure(engine.open(name.trim(), approver.trim() || null)));
  };
  return (
    <form className="po-form" onSubmit={go}>
      <h2>Open your payout desk</h2>
      <p className="rk-note">{TELLS}</p>
      <Line label="Firm" maxLength={80} placeholder="Name your people know" value={name} onChange={(e) => call(e.target.value)} />
      <Line
        label="Who approves with you"
        maxLength={40}
        placeholder="@name"
        autoCapitalize="none"
        value={approver}
        onChange={(e) => ask(e.target.value)}
      />
      <p className={wrong ? 'rk-warn' : 'rk-note'}>
        {wrong
          ? 'A name has 3 to 32 letters, digits or _.'
          : [two, 'Their name is in their account, under You. You get a link for them.'].filter(Boolean).join(' ')}
      </p>
      <Bad one={one} />
      <button type="submit" className="press" disabled={off}>
        {one.busy ? 'Opening…' : 'Open payout desk'}
      </button>
    </form>
  );
}
const linkTo = (part: string): string => `${location.origin}/my/payouts/${part}`;
function Approver({ engine, desk, limits }: { engine: PayoutsPart; desk: RoomDesk; limits: DeskRoom['limits'] }): JSX.Element | null {
  const { approver } = desk,
    [asks, ask] = useState(false),
    [typed, type] = useState(''),
    one = useOne(),
    off = !!one.busy || !NAME.test(typed);
  if (approver?.joined) return null;
  if (approver && !asks)
    return (
      <div className="po-link">
        <p className="rk-note">{`Send @${approver.handle} this link. It opens for nobody else. Until they have opened it, nothing can be approved.`}</p>
        <code>{linkTo(`join/${approver.code}`)}</code>
        <div className="po-acts">
          <Copy of={linkTo(`join/${approver.code}`)} words="Copy link" />
          <button type="button" className="m-copy" onClick={() => ask(true)}>
            Choose somebody else
          </button>
        </div>
      </div>
    );
  return (
    <form
      className="po-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!off) void one.run('name', async () => sure(engine.approver(typed.trim()))).then((done) => done && (ask(false), type('')));
      }}
    >
      <Line
        label="Who approves with you"
        maxLength={40}
        placeholder="@name"
        autoCapitalize="none"
        value={typed}
        onChange={(e) => type(e.target.value)}
      />
      {twoSays(limits) ? <p className="rk-note">{twoSays(limits)}</p> : null}
      <Bad one={one} />
      <div className="po-acts">
        <button type="submit" className="press quiet" disabled={off}>
          {one.busy ? 'Saving…' : 'Name them'}
        </button>
        {asks ? (
          <button type="button" className="m-copy" onClick={() => ask(false)}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
export function Desk({ engine, room, to }: { engine: PayoutsPart; room: DeskRoom; to(at: string): void }): JSX.Element {
  const { desk, limits } = room,
    plug = usePlug(),
    now = useKnown(plug.pay?.now),
    frozen = useFreeze(plug),
    signer = useSigner(engine, desk?.wallet ?? null);
  if (!desk) return <OpenDesk engine={engine} limits={limits} />;
  // A payout leaves their own wallet, so their limit for 24 hours counts it like every other payment.
  const today = now?.today,
    day = today?.limit ?? null,
    most = day !== null && cmp(day, limits.perPayout) < 0 ? day : limits.perPayout,
    can = frozen || now?.stopped ? '0' : today ? signer.most : null,
    /** When their limit lets more go than that. */
    next = today && !frozen && !now?.stopped && can !== null && can === noBetter(today.left) && cmp(can, most) < 0 ? today.more : null,
    /** A cent more than one day lets go: whether a higher limit would help at all. */
    more = day !== null && most === day && !frozen ? add(day, '0.01') : null,
    raises = more === null ? '' : raiseSays(today?.raise, more).trim();
  return (
    <div className="po-form">
      <h2>{desk.name}</h2>
      <dl className="po-sums">
        <Row name="Paid from">{`${signer.name}, ${short(desk.wallet)}`}</Row>
        <Row name="Approves with you">
          {desk.approver ? `@${desk.approver.handle}${desk.approver.joined ? '' : ', not yet'}` : 'Nobody'}
        </Row>
        <Row name="Most in one payout">
          {brief(most)}, {peopleSays(limits.people)}
        </Row>
        {today && can === null ? <Row name="You can pay now">–</Row> : null}
        {can !== null && cmp(can, most) < 0 ? <Row name="You can pay now">{brief(can)}</Row> : null}
        {next ? <Row name="More">{`${brief(noBetter(next.amount))} ${fromWhen(next.from, Date.now())}`}</Row> : null}
        <Row name="Fee">None</Row>
      </dl>
      {signer.other ? <p className="rk-note">{`${signer.other} This desk pays from ${signer.called}.`}</p> : null}
      {raises ? <p className="rk-note">{raises}</p> : null}
      <RaiseLimit costs={more} />
      <Approver engine={engine} desk={desk} limits={limits} />
      <button type="button" className="press" onClick={() => to('new')}>
        New payout
      </button>
    </div>
  );
}
export const ApprovesFor = ({ room }: { room: DeskRoom }): JSX.Element | null =>
  room.approvesFor.length ? (
    <p className="rk-note po-pad">{`You approve for ${room.approvesFor.map(({ firm, by }) => `${firm} (@${by})`).join(', ')}.`}</p>
  ) : null;
/** Whether a yes of its owner is still to be given and would be new to their limit for 24 hours. One that came and whose answer got lost is counted in it. */
const isNew = (one: RoomSummary): boolean =>
  one.role === 'owner' && (one.state === 'draft' || (one.state === 'awaiting_approval' && one.waitsForMe && !one.counted));
/** Their own limit refuses this one now: how much goes and when more can stands on its page. */
function useOverDay(): (one: RoomSummary) => boolean {
  const now = useKnown(usePlug().pay?.now);
  return (one) => one.state === 'awaiting_approval' && isNew(one) && one.total !== null && limitNo(now, one.total) !== null;
}
/** What waits for them stands first. */
export function List({ room, to, on }: { room: DeskRoom; to(at: string): void; on?: string | undefined }): JSX.Element {
  const over = useOverDay(),
    waits = (one: RoomSummary): boolean => one.waitsForMe && !over(one),
    all = [...room.payouts].sort((a, b) => Number(waits(b)) - Number(waits(a)));
  return all.length ? (
    <div className="po-list">
      {all.map((one) => (
        <button key={one.id} type="button" className="py-hit" aria-current={one.id === on || undefined} onClick={() => to(one.id)}>
          <Letter of={one.title} dim={!waits(one) && !isMoving(one)} />
          <span>
            <b>{one.title}</b>
            <small>
              {[
                stateSays(one, over(one)),
                one.role === 'approver' ? one.firm : peopleSays(one.people),
                dayDate(Date.parse(one.createdAt)),
              ].join(' · ')}
            </small>
          </span>
          <b className="po-sum">{one.total === null ? '–' : exact(one.total)}</b>
          <Sign of="go" />
        </button>
      ))}
    </div>
  ) : (
    <p className="rk-note po-pad">No payouts yet.</p>
  );
}

/** What somebody pastes or takes from a file. What is wrong with it is said by the service, line by line. */
function Typed({ value, set, off }: { value: string; set(to: string): void; off: boolean }): JSX.Element {
  return (
    <>
      <label className="po-line">
        <span>One person a line: address, amount, name</span>
        <textarea
          rows={7}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          disabled={off}
          placeholder={'0x…, amount, name\n0x…, amount, name'}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label className="m-copy po-file">
        Take it from a file
        <input
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          disabled={off}
          onChange={(e) => {
            const [file] = e.target.files ?? [];
            e.target.value = '';
            if (file) void file.text().then(set);
          }}
        />
      </label>
    </>
  );
}
export function New({ engine, to }: { engine: PayoutsPart; to(at: string): void }): JSX.Element {
  const [title, call] = useState(''),
    [list, write] = useState(''),
    // One number for this list. Pressed again, also after a lost answer, it is the same payout.
    [id, renew] = useState(() => crypto.randomUUID()),
    one = useOne(),
    off = !!one.busy || !title.trim() || !list.trim(),
    changed = (set: (to: string) => void) => (next: string) => {
      one.hush();
      renew(crypto.randomUUID());
      set(next);
    };
  const go = (e: FormEvent): void => {
    e.preventDefault();
    if (off) return;
    void one.run('make', async () => to((await inOneForm(engine, await sure(engine.make(id, title.trim(), withHeading(list))))).id));
  };
  return (
    <form className="py-bill po-form" onSubmit={go}>
      <Top title="New payout" press={() => to('')} words="Cancel" />
      <Line label="For" maxLength={80} placeholder="January" value={title} onChange={(e) => changed(call)(e.target.value)} />
      <Typed value={list} set={changed(write)} off={!!one.busy} />
      <p className="rk-note">The people you pay see your firm and what it is for.</p>
      <Bad one={one} />
      <button type="submit" className="press" disabled={off}>
        {one.busy ? 'Checking…' : 'Check the list'}
      </button>
    </form>
  );
}
/** `asks`: the amounts that can be read two ways are asked over the list, all at once. */
function People({ of, asks }: { of: RoomPayout; asks: boolean }): JSX.Element {
  const whole = of.problems.filter((one) => one.line === null);
  return (
    <>
      {whole.map((one) => (
        <p key={one.says} className={one.level === 'error' ? 'rk-warn' : 'rk-note'}>
          {one.says}
        </p>
      ))}
      <ol className="po-people" aria-label="People on this list">
        {of.lines.map((one) => {
          const found = of.problems.filter((p) => p.line === one.line),
            // Until that is said it is no sum, and stands as it was written.
            isOpen = canBeTwo(one.amount) && !found.some((p) => p.isTooFine) && (asks || found.some((p) => p.level === 'error'));
          return (
            <li key={one.line}>
              <span>
                <b>{one.name ?? short(one.address)}</b>
                <small title={one.address}>
                  {one.name ? short(one.address) : one.newAddress && of.role === 'owner' ? 'New address' : ''}
                </small>
              </span>
              <b>{!isOpen && /^\d+(\.\d+)?$/.test(one.amount) ? exact(one.amount) : one.amount || '–'}</b>
              {one.state === 'refused' || one.state === 'returned' ? (
                <p className="rk-warn">Couldn’t be paid. The amount came back.</p>
              ) : null}
              {found
                .filter(() => !(asks && isOpen))
                .map((p) => (
                  <p key={p.says} className={p.level === 'error' ? 'rk-warn' : 'rk-note'}>
                    {p.says}
                  </p>
                ))}
            </li>
          );
        })}
      </ol>
    </>
  );
}
interface OneProps {
  readonly engine: PayoutsPart;
  readonly id: string;
  readonly room: DeskRoom;
  readonly to: (at: string) => void;
  readonly hold: HoldOf;
}
export function Payout(props: OneProps): JSX.Element {
  const { engine, id, room, to } = props,
    [every, set] = useState(2_000),
    asked = useAsked(
      useCallback(async () => {
        const now = await engine.look(id);
        set(now && (isMoving(now) || now.held.some((one) => one.stopping)) ? 2_000 : 10_000);
        return now;
      }, [engine, id]),
      every,
    );
  if (!asked.is)
    return (
      <>
        <Top title="Payout" press={() => to('')} words="Done" />
        <p className="rk-note" role="status">
          {asked.is === null
            ? 'This payout isn’t here.'
            : asked.lost === null
              ? 'Loading the payout'
              : 'This payout can’t be read right now. Don’t pay these people again.'}
        </p>
      </>
    );
  return (
    <Stands key={`${id}:${asked.is.version}`} {...props} of={asked.is} lost={asked.lost !== null} again={asked.again} desk={room.desk} />
  );
}
function Stands({
  engine,
  of,
  to,
  hold,
  lost,
  again,
  desk,
}: OneProps & { of: RoomPayout; lost: boolean; again(): Promise<void>; desk: RoomDesk | null }): JSX.Element {
  const one = useOne(),
    [edits, edit] = useState<string | null>(null),
    [read, accept] = useState(false),
    [why, say] = useState(''),
    plug = usePlug(),
    now = useKnown(plug.pay?.now),
    frozen = useFreeze(plug),
    isOwner = of.role === 'owner',
    signer = useSigner(engine, (isOwner ? desk?.wallet : of.terms?.second) ?? null),
    isDraft = of.state === 'draft',
    approver = isOwner ? (desk?.approver ?? null) : null,
    waitsToJoin = isDraft && approver !== null && !approver.joined,
    /** Somebody on it was paid for the same thing before, so it has to be said what this is for. */
    asksWhy = isDraft && of.problems.some((p) => p.paidBefore),
    /** It is refused at their yes, so it is said before anybody gives one. */
    limit = isNew(of) && of.total !== null && !frozen ? limitNo(now, of.total) : null,
    mine = isOwner && isDraft ? of.errors === 0 && !waitsToJoin : of.waitsForMe,
    off =
      !!one.busy ||
      frozen !== false ||
      lost ||
      limit !== null ||
      of.total === null ||
      (isDraft && ((of.warnings > 0 && !read) || (asksWhy && !why.trim()))),
    /** An amount that can be one or a thousand. Nothing of this list is a sum before that is said. */
    asks = isOwner && isDraft ? oneForm(linesOf(of)).asks : null,
    says = nowSays(of, approver?.handle ?? null),
    canRelease = isOwner && of.held.some((one) => one.toStop),
    needsOther = signer.other !== null && (mine || canRelease),
    does = (name: string, work: () => Promise<Payouts<RoomPayout>>): void =>
      void one.run(name, async () => {
        try {
          await sure(work());
        } finally {
          await again();
        }
      });
  if (edits !== null)
    return (
      <form
        className="py-bill po-form"
        onSubmit={(e) => {
          e.preventDefault();
          does('list', async () => ({ is: await inOneForm(engine, await sure(engine.change(of, changedList(edits)))) }));
        }}
      >
        <Top title={of.title} press={() => edit(null)} words="Cancel" />
        <Typed value={edits} set={edit} off={!!one.busy} />
        <Bad one={one} />
        <button type="submit" className="press" disabled={!!one.busy || !edits.trim()}>
          {one.busy ? 'Checking…' : 'Check the list'}
        </button>
      </form>
    );
  return (
    <div className={`py-bill po-one${of.state === 'paid' ? ' paid' : ''}`}>
      <Top title={of.title} press={() => to('')} words="Done" />
      <Sum>{of.total === null ? '–' : exact(of.total)}</Sum>
      <p className="py-state" role="status">
        {stateSays(of, !isDraft && limit !== null)}
      </p>
      {says ? <p className="rk-note">{says}</p> : null}
      {lost ? <p className="rk-warn">No answer right now. This is the last we heard.</p> : null}
      <dl className="po-sums">
        <Row name={isOwner ? 'From' : 'Paid by'}>{isOwner ? `${signer.name} · ${of.firm}` : of.firm}</Row>
        <Row name="People">{of.people}</Row>
        {heldSays(of, Date.now()).map((words) => (
          <Row key={words} name="On hold">
            {words}
          </Row>
        ))}
      </dl>
      {asks ? (
        <div className="po-form">
          <p className="rk-note">{`Your answer counts for every amount on this list that is written like ${asks}.`}</p>
          <WhichNumber
            value={`${asks.replace(',', '.')}?`}
            unit="$"
            pick={(amount) =>
              one.busy || does('list', () => engine.change(of, changedList(listOf(oneForm(linesOf(of), cmp(amount, '1000') >= 0).lines))))
            }
          />
        </div>
      ) : null}
      <People of={of} asks={asks !== null} />
      {asksWhy ? (
        <Line
          label="What is this payment for?"
          maxLength={120}
          placeholder="Second half of January"
          value={why}
          onChange={(e) => say(e.target.value)}
        />
      ) : null}
      {of.paysAgainFor ? (
        <p className="rk-note">
          Somebody on this list was paid before. This is for: <span translate="no">{of.paysAgainFor}</span>
        </p>
      ) : null}
      {isDraft && of.warnings > 0 && of.errors === 0 ? (
        <label className="po-check">
          <input type="checkbox" checked={read} onChange={(e) => accept(e.target.checked)} />
          <span>{of.warnings === 1 ? 'I read the note on this list.' : `I read the ${of.warnings} notes on this list.`}</span>
        </label>
      ) : null}
      {waitsToJoin ? <p className="rk-warn">{`@${approver.handle} has to open your link before this can be approved.`}</p> : null}
      {mine && frozen ? <p className="rk-warn">{FROZEN}</p> : null}
      <Bad one={one} />
      {limit ? (
        <>
          <p className="rk-warn">{limit}</p>
          <RaiseLimit costs={of.total} />
        </>
      ) : null}
      {needsOther ? (
        <OpenSigner
          one={one}
          of={signer}
          does={!mine ? 'The dollars on hold are in' : isOwner ? 'This is paid from' : 'You approve this with'}
        />
      ) : null}
      {mine && !signer.other
        ? hold({
            off,
            go: () => does('approve', () => engine.approve(of, asksWhy ? why.trim() : undefined)),
            words:
              one.busy === 'approve'
                ? 'Approving…'
                : of.total === null
                  ? 'Hold to approve'
                  : `Hold to approve ${exact(of.total)} to ${peopleSays(of.people)}`,
          })
        : null}
      {isOwner ? (
        <div className="po-acts">
          {of.state === 'awaiting_approval' && !of.waitsForMe ? <Copy of={linkTo(of.id)} words="Copy link for them" /> : null}
          {isDraft ? (
            <button type="button" className="m-copy" disabled={!!one.busy} onClick={() => edit(listOf(of.lines))}>
              Change the list
            </button>
          ) : null}
          {of.state === 'awaiting_approval' || of.state === 'approved' ? (
            <button type="button" className="m-copy" disabled={!!one.busy} onClick={() => does('back', () => engine.takeBack(of.id))}>
              {one.busy === 'back' ? 'Cancelling…' : 'Cancel payout'}
            </button>
          ) : null}
          {canRelease && !signer.other ? (
            <button type="button" className="m-copy" disabled={!!one.busy} onClick={() => does('free', () => engine.release(of))}>
              {one.busy === 'free' ? 'Releasing…' : 'Release now'}
            </button>
          ) : null}
          {of.state === 'withdrawn' || of.state === 'expired' ? (
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => does('on', () => engine.goOn(of.id))}>
              Use this list again
            </button>
          ) : null}
        </div>
      ) : null}
      <ReceiptNo of={of.transaction ?? of.id} />
    </div>
  );
}

/** What the second person's link opens. Under any other name it leads nowhere, and that is all it says. */
export function Join({ engine, code, to }: { engine: PayoutsPart; code: string; to(at: string): void }): JSX.Element {
  const one = useOne(),
    [joined, set] = useState<Invitation | null>(null),
    asked = useAsked(
      useCallback(() => engine.invitation(code), [engine, code]),
      null,
    ),
    said = asked.is,
    me = useKnown(usePlug().person?.me)?.handle ?? null,
    is = joined ?? (said && 'is' in said ? said.is : null);
  if (!is)
    return (
      <div className="po-form">
        <h2>Approve payouts</h2>
        <p className="rk-note" role="status">
          {said && 'words' in said ? said.words : asked.lost === null ? 'Opening your link' : 'Your link can’t be read right now.'}
        </p>
        {said && 'words' in said && me !== null ? (
          <div className="po-acts">
            <p className="rk-note">{`You are signed in as @${me}. Whoever sent you the link has to name you by exactly that.`}</p>
            <Copy of={`@${me}`} words="Copy your name" />
          </div>
        ) : null}
        {said || asked.lost !== null ? (
          <button type="button" className="press quiet" onClick={() => void asked.again()}>
            Check again
          </button>
        ) : null}
      </div>
    );
  return (
    <div className="po-form">
      <h2>{is.firm}</h2>
      <p className="rk-note">
        {is.joined
          ? `You approve this firm’s payouts together with @${is.by}.`
          : `@${is.by} asks you to approve this firm’s payouts. You see each list and its total, and approve it with your own wallet. Nothing is paid out of your wallet.`}
      </p>
      <Bad one={one} />
      {is.joined ? (
        <button type="button" className="press" onClick={() => to('')}>
          See payouts
        </button>
      ) : (
        <button
          type="button"
          className="press"
          disabled={!!one.busy}
          onClick={() => void one.run('join', async () => set(await sure(engine.join(code))))}
        >
          {one.busy ? 'Saving…' : 'Approve for this firm'}
        </button>
      )}
    </div>
  );
}
