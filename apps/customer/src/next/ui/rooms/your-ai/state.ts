/** What the room of their assistant knows: where a job stands, and what is said of it. It works out nothing about money or orders: those come from the Lab and from what trades by itself. */
import { nearest } from '../../../base/cents.ts';
import type { AssistantJob } from '../../../plug/person.ts';
import type { AssistantRunState, TestIdea } from '../../../plug/rooms/ai.ts';
import type { AloneRun } from '../../../plug/alone.ts';
import type { Dec } from '../../../plug.ts';
import type { LabResult } from '../../../plug/lab.ts';
import { answerOf, exact } from '../../lab/words.ts';
import { liesIn } from '../../../base/also-said.ts';
import { abs, sign } from '../../../base/dec.ts';
import { short, sum } from '../../pay/words.ts';

export type Limits = Extract<AssistantJob['proposals'][number], { tool: 'prepare_run' }>;
export type Payment = Extract<AssistantJob['proposals'][number], { tool: 'prepare_payment' }>;
export const ideaOf = (job: AssistantJob): TestIdea | undefined => job.proposals.find((p): p is TestIdea => p.tool === 'test');
export const limitsOf = (job: AssistantJob): Limits | undefined => job.proposals.find((p): p is Limits => p.tool === 'prepare_run');
export const paymentOf = (job: AssistantJob): Payment | undefined => job.proposals.find((p): p is Payment => p.tool === 'prepare_payment');

/** Open, and its time isn't over. */
export const isOn = (job: AssistantJob, now: number): boolean => job.state === 'open' && Date.parse(job.until) > now;

/** Something of it may still trade or hold something, or nobody can say that it doesn't. */
export const mayTrade = (run: AssistantRunState): boolean => run !== 'not_started' && run !== 'closed' && run !== 'never';

/** The four steps of a job, in their order. The number is how many of them are behind it. */
export const STEPS = ['Idea', 'First test', 'Closed days', 'Trades'] as const;
export const behind = (test: { readonly first: boolean; readonly last: boolean }, run: AssistantRunState): number =>
  run !== 'not_started' && run !== 'never' ? 4 : test.last ? 3 : test.first ? 2 : 1;

/** The days it is tested on, and those that stay closed until somebody opens them once. */
export const daysOf = (idea: Pick<TestIdea, 'days'>): { readonly open: number; readonly closed: number } =>
  idea.days === 2 ? { open: 1, closed: 1 } : { open: 63, closed: 27 };
/**
 * Why this test can never be checked on days nobody has looked at, as the Lab says it: none were kept back, or another test showed them since.
 * Null: they are still closed, or were opened for exactly this idea.
 */
export const uncheckable = (r: LabResult | null): string | null => r?.trust?.checks.find((one) => one.name === 'unseen_days')?.says ?? null;
export const dayWords = (n: number): string => (n === 1 ? 'day' : `${n} days`);
/**
 * Its test in one line once it trades. Both parts stand there with their own days and trades: the average beside it counts the first days, so a sum of the
 * last days alone would never add up to it. It begins as the lab answers: with the doubt, where there is one.
 */
export function backOf(idea: Pick<TestIdea, 'days'>, first: LabResult, last: LabResult | null): string {
  const { open, closed } = daysOf(idea),
    [begins] = answerOf(last ?? first),
    // In cents, because whoever multiplies the average with the trades looks for exactly this sum.
    made = (r: LabResult): string => {
      const net = nearest(r.net),
        way = sign(net);
      return r.trades === 0
        ? 'traded nothing'
        : `${way < 0 ? `lost ${sum(abs(net))}` : way > 0 ? `made ${sum(net)}` : 'made nothing'} in ${r.trades} ${r.trades === 1 ? 'trade' : 'trades'}`;
    },
    start = (last ?? first).trades === 0 ? 'It' : begins,
    // The average above counts only what a rule closed (`testedOf`), the sum here all of it. Said, because whoever multiplies the two finds the gap.
    cut = [last, first].filter((r) => r?.list.some((t) => t.ended === 'end')).length,
    without =
      cut === 0
        ? ''
        : ` Counted here, but not in the average above: the ${cut === 1 ? 'trade that was' : 'two trades that were'} still open at the end.`;
  return last
    ? `Its test. ${start} ${made(last)} on the last ${dayWords(closed)}, and ${made(first)} on the first ${dayWords(open)}.${without}`
    : `Its test. ${start} ${made(first)} on the first ${dayWords(open)}.${without}`;
}

/** The rule in its parts, each a thing that happens. */
export function ruleOf(idea: TestIdea): readonly (readonly [string, string])[] {
  const kind = idea.rule === 'ema_cross' ? 'EMA' : 'SMA',
    holds = idea.rule === 'sma_above_hold';
  return [
    [
      `Buys ${idea.market}`,
      holds ? `while the ${idea.fast} ${kind} is above the ${idea.slow}` : `when the ${idea.fast} ${kind} crosses above the ${idea.slow}`,
    ],
    ['Sells', holds ? `${idea.stopPercent}% below, or at the end` : `when it crosses back, or ${idea.stopPercent}% below`],
    ['Looks', idea.interval === '1m' ? 'every minute' : 'every hour'],
  ];
}

type Stop = NonNullable<AssistantJob['stopped']>;
/** Why a run ended, where the run itself can't be read. */
export const STOPPED: Record<Stop['reason'], string> = {
  user_stop: 'you stopped it',
  liquidated: 'the exchange closed its trade by force',
  account_frozen: 'its account was frozen',
  attempts_exhausted: 'an order kept failing',
  daily_loss: 'it reached its limit for a day',
  total_loss: 'it reached its limit in all',
  person_daily_loss: 'you reached your own limit for a day',
  unprotected: 'a trade had no stop loss',
  strategy_failed: 'the idea itself broke',
  day_unread: 'what it lost that day couldn’t be read',
  service_away: 'the service was away',
  end_time: 'its time was over',
};

/** Whether a whole cent or more lies there. Less than that can't come back, and nothing offers to bring it. */
export const hasCents = (worth: Dec): boolean => sign(liesIn({ worth })!) > 0;
/** What lies in its account, in the whole cents that come back: the figure of the button that brings it, "$499.62" for 499.628866. */
export const liesWords = (worth: Dec): string => exact(liesIn({ worth })!, false);
/** A start that ended before it could trade, and what lies in its account. An amount that can't be read is left out. */
function neverOf(worth: Dec | null, permission: boolean | null): string {
  const lies = worth !== null && hasCents(worth) ? `${liesWords(worth)} is still in its account` : '',
    lists = permission ? 'the exchange still lists its permission' : '';
  if (lies || lists) return ['Over. It never traded', lies, lists].filter(Boolean).join(', and ');
  if (worth === null || permission === null) return 'Over. It never traded';
  return `Over. It never traded and holds ${sign(worth) > 0 ? 'less than a cent' : 'no money'}`;
}
/**
 * One line for a job in the list, from what is known now. A review alone never says that something trades. `worth`: what lies in its account, null while
 * nobody can say. `left`: of a start that never traded, what they had signed for it and still can arrive, or stands there.
 */
export function lineOf(
  job: AssistantJob,
  run: AssistantRunState,
  now: number,
  worth: Dec | null = null,
  left: AloneRun['left'] = undefined,
): string {
  if (run === 'running') return 'Trades by itself';
  if (run === 'waiting') return 'Waits for your wallet';
  if (run === 'stopping') return 'Stopped, and still closing its trade';
  if (run === 'open') return 'Stopped, and a trade is still open';
  if (run === 'never')
    return left?.arrives ? 'Taken back, and what you signed has no answer yet' : neverOf(worth, left ? left.permission : false);
  if (run === 'closed') return 'Stopped, nothing is open';
  if (run === 'unknown') return 'Whether it trades can’t be read';
  if (job.state === 'locked') return 'Locked';
  if (!isOn(job, now)) return job.state === 'ended' ? 'Disconnected' : 'Its time is over';
  if (limitsOf(job)) return job.refused ? 'Didn’t start, nothing trades' : 'Asks to trade by itself';
  if (paymentOf(job)) return 'Asks you to pay';
  if (ideaOf(job)) return 'Has an idea for you';
  return 'Connected, no idea yet';
}
/**
 * What was seen of its run last, also when that is old by now. `trades`: it could open something or held something then, so its stop has to stay in reach.
 * `unread`: they agreed to a run, and there is no list to look in.
 */
export function seenOf(job: AssistantJob, runs: readonly AloneRun[] | null): 'trades' | 'unread' | null {
  if (!runs) return (job.reviewedTest || job.ownerSawStart) && !job.stopped ? 'unread' : null;
  const run = runs.find((one) => one.id === job.id);
  return run && (run.state !== 'over' || run.leaving || run.closing || !run.holds || run.holds.length > 0) ? 'trades' : null;
}
/** What may still hold something and what waits for them comes first, then what trades, then the newest. A run that can't be read right now keeps its place. */
export function firstOf(
  jobs: readonly AssistantJob[],
  runs: (job: AssistantJob) => AssistantRunState,
  now: number,
  seen: (job: AssistantJob) => ReturnType<typeof seenOf> = () => null,
): AssistantJob | undefined {
  const rank = (job: AssistantJob): number => {
    const run = runs(job);
    if (run === 'open' || run === 'stopping' || (run === 'unknown' && seen(job) === 'trades')) return 0;
    if (isOn(job, now)) return job.proposals.length ? 1 : 3;
    return run === 'running' || run === 'waiting' || (run === 'unknown' && seen(job)) ? 2 : 9;
  };
  return [...jobs]
    .map((job) => ({ job, rank: rank(job) }))
    .filter((one) => one.rank < 9)
    .sort((a, b) => a.rank - b.rank || Date.parse(b.job.until) - Date.parse(a.job.until))[0]?.job;
}

/** What was open when it stopped, as far as anybody saw it. A closed job never says by itself that nothing is open. */
export const EXPOSED: Record<'closed' | 'closing' | 'unknown', string> = {
  closed: 'Nothing was open any more.',
  closing: 'Its trade was still being closed.',
  unknown: 'Whether a trade is still open can’t be read right now.',
};
/** "$50 at a time, at most $100 open": what a run may do, each with its name. */
export const allowsOf = (idea: TestIdea, limits: Limits): readonly (readonly [string, string])[] => [
  ['Gets', short(idea.money)],
  ['Each trade', short(idea.order)],
  ['Open at once', `${short(limits.maxOpen)}, up to ${limits.maxLeverage}×`],
  ['Stops after losing', `${short(limits.dailyLoss)} in a day or ${short(limits.totalLoss)} in all`],
  ['Orders', `${limits.ordersPerMinute} a minute at most`],
];
