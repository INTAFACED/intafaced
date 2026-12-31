/** What their assistant asks for: that its idea trades by itself, or that somebody is paid. Each is read first, and agreed to in a second step of its own. */
import { useContext, useState, type JSX, type ReactNode } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { AlonePart, AloneStarted, AloneStep } from '../../../plug/alone.ts';
import type { AssistantInbox, AssistantJob } from '../../../plug/person.ts';
import type { LabPart } from '../../../plug/lab.ts';
import type { Connector, TestIdea } from '../../../plug/rooms/ai.ts';
import { HouseIs, day, hour, useKnown, usePlug } from '../../columns/kit.tsx';
import { leavesOf } from '../../lab/alone/state.ts';
import { shortOf, signWords } from '../../lab/alone/words.ts';
import { dollars, exact, pct } from '../../lab/words.ts';
import { short } from '../../pay/words.ts';
import { useOne } from '../family.tsx';
import { Bad } from './idea.tsx';
import { allowsOf, dayWords, daysOf, uncheckable, type Limits, type Payment } from './state.ts';

export const whenOf = (iso: string): string => `${day(Date.parse(iso))} at ${hour(Date.parse(iso))}`;
/** The one yes of a screen, held until it is full. */
export type HoldTo = (p: { off: boolean; go(): void; words: string }) => ReactNode;

export function Allows({ idea, limits }: { idea: TestIdea; limits: Limits }): JSX.Element {
  return (
    <dl className="ai-allows">
      {allowsOf(idea, limits).map(([name, is]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{is}</dd>
        </div>
      ))}
      <div>
        <dt>Ends by itself</dt>
        <dd>{whenOf(limits.until)}</dd>
      </div>
    </dl>
  );
}
/** The run it wrote down, where nothing may start yet: what it asks for can be read, and there is no press that ends in a refusal. */
export const CantStart = ({ unread, ...p }: { idea: TestIdea; limits: Limits; unread: boolean }): JSX.Element => (
  <>
    <Allows {...p} />
    <p className="rk-note">
      {unread
        ? 'What trades by itself can’t be read right now, so nothing new can begin. We keep asking.'
        : 'An idea can’t start by itself here yet. As soon as it can, the button appears here.'}
    </p>
  </>
);
/** What they have, where that is less than it gets: said before the yes, because a start without the money is over for good. */
function useShort(alone: AlonePart, money: Dec | null): string | null {
  const plug = usePlug(),
    account = useKnown(plug.account),
    open = useKnown(plug.positions),
    told = useLive(plug.spend?.trading ?? NOT_YET),
    lies = useKnown(alone.free);
  // What an earlier idea left counts too, so nothing is said before that is read.
  return money === null || !lies || lies.includes(null) ? null : shortOf(money, { ...leavesOf(plug, account, open, told), lies });
}
type Checks = NonNullable<AssistantJob['checked']>;
const isBad = (one: Checks[number]): boolean => one.verdict !== 'nothing_against_it' || one.net.startsWith('-');

/** So long the list may take until it shows a run that just began. */
const SHOWS_MS = 20_000;

/** The run it asks for. First the figures of its tests are read anew, and only what stood there then can be agreed to. */
export function AsksToRun({
  job,
  inbox,
  lab,
  alone,
  idea,
  limits,
  testId,
  again,
  stands,
  refused,
  hold,
}: {
  job: AssistantJob;
  inbox: AssistantInbox;
  lab: LabPart;
  alone: AlonePart;
  idea: TestIdea;
  limits: Limits;
  testId: string;
  /** It was agreed to before, and nothing of it is in the list. */ again: boolean;
  /** Something of its start stands already, so its money may lie there. */ stands?: boolean;
  /** Its start was turned down, and no run of it stands. */ refused?: AssistantJob['refused'];
  hold: HoldTo;
}): JSX.Element {
  const now = useNow(1000),
    lacks = useShort(alone, stands ? null : idea.money),
    test = useLive(lab.test(testId)),
    one = useOne(),
    [shown, show] = useState<Checks | null>(null),
    [warning, warn] = useState<Extract<AloneStarted, { is: 'asks' }> | null>(null),
    [step, at] = useState<AloneStep | null>(null),
    /** When it was started here. What it does after that stands in its list, never in this page's own memory. */
    [begun, begin] = useState<number | null>(null),
    t = test.is === 'known' && test.value.state.is === 'done' ? test.value : null,
    over = Date.parse(limits.until) <= now,
    // Another test, or new figures of this one, came in since: what they read isn't what would be agreed to any more.
    changed = !!shown && !!job.checked && JSON.stringify(shown) !== JSON.stringify(job.checked),
    bad = (shown ?? []).filter(isBad);
  if (!t)
    return (
      <>
        <Allows idea={idea} limits={limits} />
        <p className="rk-note">
          {test.is === 'unknown' ? 'Its test can’t be read right now, so it can’t begin.' : 'It can begin once its first test is done.'}
        </p>
      </>
    );
  if (t.id !== testId || t.coin !== idea.market || t.step !== idea.interval || !t.asRun || t.asRun.open.length > 0 || t.madeUp)
    return <p className="rk-warn">Its test and what it asks for aren’t the same idea, so it can’t begin.</p>;
  const forget = (): void => {
    show(null);
    warn(null);
  };
  const read = (): void =>
    void one.run('read', async () => {
      const r = await inbox.decide({ action: 'check_run', id: job.id, testId });
      if (!r.ok || r.job?.id !== job.id || r.job.checked?.[0]?.testId !== testId)
        throw new Error('The Lab couldn’t confirm the figures of its test right now. Nothing began.');
      warn(null);
      show(r.job.checked);
    });
  const start = (): void =>
    void one
      .run(
        'start',
        async () => {
          if (!shown) return;
          const r = await inbox.decide({
            action: 'review_run',
            id: job.id,
            review: { idea, limits, testId, checks: shown },
            acknowledged: bad.map((x) => x.testId),
          });
          if (!r.ok || r.job?.id !== job.id || r.job.reviewedTest !== testId) {
            forget();
            throw new Error('This job changed or ended meanwhile. Nothing began. Read it again.');
          }
          const a = await alone.start(
            {
              id: job.id,
              test: testId,
              name: t.name,
              coin: idea.market,
              candleMs: idea.interval === '1m' ? 60_000 : 3_600_000,
              money: idea.money,
              each: idea.order,
              stop: idea.stopPercent,
              named: [],
              accepts: warning?.verdict ?? bad.at(-1)?.verdict ?? null,
              bigger: warning?.big ?? false,
              limits: { open: limits.maxOpen, times: limits.maxLeverage, day: limits.dailyLoss, total: limits.totalLoss },
              assistant: { until: limits.until, ordersPerMinute: limits.ordersPerMinute },
            },
            (next) => at(next),
          );
          at(null);
          // Only this page heard the reason, so it passes it on. Whether a run stands, the other devices read in the list of runs.
          if ((a.is === 'no' || a.is === 'asks') && !a.begun)
            await inbox
              .decide({ action: 'start_refused', id: job.id, testId, words: (a.is === 'no' ? a.words : a.says).slice(0, 400) })
              .catch(() => undefined);
          if (a.is === 'trades') begin(Date.now());
          else if (a.is === 'asks') warn(a);
          else throw new Error(a.words);
        },
        'No answer came. Look here again in a moment before you press: it may have begun.',
      )
      .then(() => at(null));
  // The list is read every few seconds. Where it still doesn't show it, the same press looks for it again, and never makes a second one.
  if (begun !== null && now - begun < SHOWS_MS)
    return (
      <p className="rk-note" role="status">
        It begins. This page shows how it does as soon as the first answer is there.
      </p>
    );
  return (
    <>
      <Allows idea={idea} limits={limits} />
      <p className="rk-note">
        A price that jumps can take more than a limit says, but never more than the {short(idea.money)} it gets. Your own limit for a day
        holds as well.
      </p>
      {again ? (
        <p className="rk-note">You agreed to this before, and it isn’t in your list. Starting it again never makes a second one.</p>
      ) : null}
      {refused && !shown && !warning && !one.bad ? (
        <p className="rk-warn" role="status">
          It didn’t start, {whenOf(refused.at)}. {refused.words}
        </p>
      ) : null}
      {shown && !changed ? (
        <ul className="ai-checks">
          {shown.map((x) => (
            <li key={x.testId} className={isBad(x) ? 'bad' : undefined}>
              <span>
                {x.kind === 'final' ? 'The last' : 'The first'} {dayWords(x.kind === 'final' ? daysOf(idea).closed : daysOf(idea).open)}
              </span>
              <b className={x.net.startsWith('-') ? 'down' : undefined}>{exact(x.net)}</b>
              <small>
                {x.trades} {x.trades === 1 ? 'trade' : 'trades'}, fell {pct(x.fallPercent.replace('-', ''), 1, false)} at most
                {x.net.startsWith('-') ? '. It lost money, so we would leave it off.' : isBad(x) ? '. This result may not hold up.' : ''}
              </small>
            </li>
          ))}
          {shown.length === 1 ? (
            <li className="rk-note">
              {uncheckable(t.state.is === 'done' ? t.state.result : null) ??
                `Nobody has looked at the last ${dayWords(daysOf(idea).closed)} yet. They would tell you more first.`}
            </li>
          ) : null}
        </ul>
      ) : null}
      {warning ? (
        <p className="rk-warn" role="alert">
          {warning.says}
        </p>
      ) : null}
      {over ? (
        <p className="rk-warn">The end it asked for has passed. Ask your assistant for a new one.</p>
      ) : lacks && !one.busy ? (
        <p className="rk-warn" role="status">
          {lacks} It gets {dollars(idea.money)}, so it can’t begin before that much can go to it.
        </p>
      ) : !shown || changed ? (
        <button type="button" className="press" disabled={!!one.busy} onClick={read}>
          {one.busy ? 'Reading its figures' : changed ? 'Its figures changed. Read them again' : 'Check it before it trades'}
        </button>
      ) : (
        <>
          {hold({
            off: !!one.busy,
            go: start,
            words: one.busy
              ? step
                ? 'Waiting for your wallet'
                : 'Starting it'
              : warning || bad.length
                ? 'Hold to let it trade anyway'
                : `Hold to let it trade with ${short(idea.money)}`,
          })}
          {step ? (
            <p className="rk-note" role="status">
              {signWords(step, short(idea.money), null)}
            </p>
          ) : (
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={forget}>
              Not now
            </button>
          )}
        </>
      )}
      <Bad words={one.bad} />
    </>
  );
}

const CHAT = { telegram: 'Telegram', discord: 'Discord' } as const;
/** Somebody it wants paid. Here nothing is signed: the press leads to the review in Pay, or for a group to the page where that is bought. */
export function AsksToPay({
  job,
  engine,
  inbox,
  of: p,
}: {
  job: AssistantJob;
  engine: Connector;
  inbox: AssistantInbox;
  of: Payment;
}): JSX.Element {
  const { pay, more } = usePlug(),
    { leave } = useContext(HouseIs),
    one = useOne(),
    items = useKnown(pay?.items),
    group = p.membership,
    // A group is paid in the room where it is sold. Where that isn't open, no press leads there.
    rooms = useKnown(more?.rooms),
    shut = !!group && !rooms?.some((x) => x.name === 'get-paid'),
    went = group ? undefined : items?.find((x) => x.id === job.id),
    paid = items ? engine.paid(job, items) : null;
  const go = (): void =>
    void one.run(
      'go',
      async () => {
        if (!group) return leave?.({ room: 'more', part: `pay/ai/${job.id}` });
        const now = await engine.membershipCheck(more, p);
        if (now.is !== 'ready')
          throw new Error(
            now.is === 'changed'
              ? 'This group asks for something else by now than your assistant wrote down. Nothing was sent.'
              : 'We couldn’t read what this group asks for right now. Nothing was sent.',
          );
        leave?.({ room: 'more', part: now.page });
      },
      'No answer came. Nothing was sent.',
    );
  const show = (): void =>
    void one.run('show', async () => {
      if (!(await engine.shareReceipt(inbox, job.id, job.id)))
        throw new Error('That didn’t go. Your assistant doesn’t have the receipt yet.');
    });
  return (
    <>
      <p className="ai-pays">
        <b>{short(p.amount)}</b> to @{p.handle}
        {group ? `, every ${group.every}` : p.note ? <span> · {p.note}</span> : ', once'}
      </p>
      {group ? (
        <p className="rk-note">
          For a group on {CHAT[group.chat]}.{' '}
          {group.freeDays
            ? `The first ${dayWords(group.freeDays)} ${group.freeDays === 1 ? 'is' : 'are'} free.`
            : 'It is paid from the first day.'}
        </p>
      ) : null}
      {job.receipt ? (
        <p className="rk-note" role="status">
          You paid it, and your assistant has the receipt.
        </p>
      ) : shut && !paid ? (
        <p className="rk-note" role="status">
          {rooms
            ? 'A group can’t be joined from here yet. Nothing was sent.'
            : 'Whether this group can be joined here can’t be read right now. Nothing was sent.'}
        </p>
      ) : (
        <div className="ai-presses">
          {paid ? (
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={show}>
              {one.busy ? 'One moment' : 'Show it the receipt'}
            </button>
          ) : (
            <button type="button" className="press quiet" disabled={!!one.busy || !leave || (!group && !pay)} onClick={go}>
              {one.busy ? 'One moment' : group ? 'Look at the group' : went ? 'See this payment' : 'Go on in Pay'}
            </button>
          )}
          <span className="rk-note">
            {paid
              ? 'You paid it. Your assistant knows that only if you show it.'
              : went
                ? 'You said yes to it already. Its receipt can be shown once nothing can undo it.'
                : 'Nothing is sent before your yes there.'}
          </span>
        </div>
      )}
      <Bad words={one.bad} />
    </>
  );
}
