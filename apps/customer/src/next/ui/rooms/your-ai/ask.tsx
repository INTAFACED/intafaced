/** What their assistant asks for: that its idea trades by itself, or that somebody is paid. Each is read first, and agreed to in a second step of its own. */
import { useContext, useState, type JSX, type ReactNode } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { AlonePart, AloneStarted, AloneStep } from '../../../plug/alone.ts';
import type { AssistantInbox, AssistantJob } from '../../../plug/person.ts';
import type { LabPart } from '../../../plug/lab.ts';
import type { Connector, TestIdea } from '../../../plug/rooms/ai.ts';
import { HouseIs, day, exactHour, hour, useKnown, usePlug } from '../../columns/kit.tsx';
import { leavesOf } from '../../lab/alone/state.ts';
import { shortOf, signWords } from '../../lab/alone/words.ts';
import { dollars, exact, pct } from '../../lab/words.ts';
import { short } from '../../pay/words.ts';
import { useOne } from '../family.tsx';
import { Bad } from './idea.tsx';
import { allowsOf, dayWords, daysOf, uncheckable, type Limits, type Payment } from './state.ts';

export const whenOf = (iso: string): string => `${day(Date.parse(iso))} at ${hour(Date.parse(iso))}`;
/** When what they agree to ends, as exactly as it was asked for. */
const endsOf = (iso: string): string => `${day(Date.parse(iso))} at ${exactHour(Date.parse(iso))}`;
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
        <dt>End time</dt>
        <dd>{endsOf(limits.until)}</dd>
      </div>
    </dl>
  );
}
/** The run it wrote down, where nothing may start yet: what it asks for can be read, and there is no press that ends in a refusal. */
export const CantStart = ({ unread, ...p }: { idea: TestIdea; limits: Limits; unread: boolean }): JSX.Element => (
  <>
    <Allows {...p} />
    <p className="rk-note">
      {unread ? 'Trading status unavailable. New strategies are blocked while we check again.' : 'Automated trading is unavailable here.'}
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
          {test.is === 'unknown' ? 'Backtest unavailable. Trading is blocked.' : 'Trading requires a completed backtest.'}
        </p>
      </>
    );
  if (t.id !== testId || t.coin !== idea.market || t.step !== idea.interval || !t.asRun || t.asRun.open.length > 0 || t.madeUp)
    return <p className="rk-warn">Couldn’t verify the requested strategy against its backtest. Trading is blocked.</p>;
  const forget = (): void => {
    show(null);
    warn(null);
  };
  const read = (): void =>
    void one.run('read', async () => {
      const r = await inbox.decide({ action: 'check_run', id: job.id, testId });
      if (!r.ok || r.job?.id !== job.id || r.job.checked?.[0]?.testId !== testId)
        throw new Error('Backtest results unavailable. Trading didn’t start.');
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
            throw new Error('This request changed or expired. Trading didn’t start. Review the request again.');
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
        'Start unconfirmed. The strategy may be trading. Check its status before retrying.',
      )
      .then(() => at(null));
  // The list is read every few seconds. Where it still doesn't show it, the same press looks for it again, and never makes a second one.
  if (begun !== null && now - begun < SHOWS_MS)
    return (
      <p className="rk-note" role="status">
        Strategy starting. Waiting for trading status.
      </p>
    );
  return (
    <>
      <Allows idea={idea} limits={limits} />
      <p className="rk-note">
        A price gap can push losses past the strategy’s limit. The full {short(idea.money)} allocation is at risk. Your daily loss limit
        also applies.
      </p>
      {again ? <p className="rk-note">You approved this strategy, but it isn’t listed. Retrying uses the same request.</p> : null}
      {refused && !shown && !warning && !one.bad ? (
        <p className="rk-warn" role="status">
          Strategy didn’t start · {whenOf(refused.at)}. {refused.words}
        </p>
      ) : null}
      {shown && !changed ? (
        <ul className="ai-checks">
          {shown.map((x) => (
            <li key={x.testId} className={isBad(x) ? 'bad' : undefined}>
              <span>
                {x.kind === 'final' ? 'Last' : 'First'} {dayWords(x.kind === 'final' ? daysOf(idea).closed : daysOf(idea).open)}
              </span>
              <b className={x.net.startsWith('-') ? 'down' : undefined}>{exact(x.net)}</b>
              <small>
                {x.trades} {x.trades === 1 ? 'trade' : 'trades'} · Max drawdown {pct(x.fallPercent.replace('-', ''), 1, false)}
                {x.net.startsWith('-') ? '. Net loss in this period.' : isBad(x) ? '. Results may not hold up.' : ''}
              </small>
            </li>
          ))}
          {shown.length === 1 ? (
            <li className="rk-note">
              {uncheckable(t.state.is === 'done' ? t.state.result : null) ?? `Last ${dayWords(daysOf(idea).closed)} not yet checked.`}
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
        <p className="rk-warn">End time passed. Ask your assistant for a new end time.</p>
      ) : lacks && !one.busy ? (
        <p className="rk-warn" role="status">
          {lacks} Starting requires {dollars(idea.money)} available.
        </p>
      ) : !shown || changed ? (
        <button type="button" className="press" disabled={!!one.busy} onClick={read}>
          {one.busy ? 'Checking figures' : changed ? 'Figures changed. Review again' : 'Review trading limits'}
        </button>
      ) : (
        <>
          {hold({
            off: !!one.busy,
            go: start,
            words: one.busy
              ? step
                ? 'Waiting for your wallet'
                : 'Starting strategy…'
              : warning || bad.length
                ? 'Hold to start trading anyway'
                : `Hold to trade with ${short(idea.money)}`,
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
      'No response. Nothing was sent.',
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
            : 'Billing starts on day one.'}
        </p>
      ) : null}
      {job.receipt ? (
        <p className="rk-note" role="status">
          Paid. Receipt shared with your assistant.
        </p>
      ) : shut && !paid ? (
        <p className="rk-note" role="status">
          {rooms ? 'Joining groups is unavailable here. Nothing sent.' : 'Group availability unknown. Nothing sent.'}
        </p>
      ) : (
        <div className="ai-presses">
          {paid ? (
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={show}>
              {one.busy ? 'One moment' : 'Share receipt'}
            </button>
          ) : (
            <button type="button" className="press quiet" disabled={!!one.busy || !leave || (!group && !pay)} onClick={go}>
              {one.busy ? 'One moment' : group ? 'View group' : went ? 'View payment' : 'Continue in Pay'}
            </button>
          )}
          <span className="rk-note">
            {paid
              ? 'Paid. Your assistant won’t see the receipt unless you share it.'
              : went
                ? 'Payment approved. You can share the receipt after settlement.'
                : 'Confirm there to send payment.'}
          </span>
        </div>
      )}
      <Bad words={one.bad} />
    </>
  );
}
