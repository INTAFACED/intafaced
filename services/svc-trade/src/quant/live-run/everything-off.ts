import { logLine } from '@intafaced/feature-kit';
import type { Principal } from '@intafaced/auth';
import type { ByItself, Switch } from '../../venue/by-itself.js';
import type { LiveRuns, RunNow } from './live-runs.js';
import { isLeftUnread } from './start-left.js';
import type { AsksStill, StillActs, StillKind } from './still-acts.js';

export const OTHER_KINDS = ['order_in_parts', 'agent_plan', 'assistant', 'armed_entry'] as const;
export type OtherKind = (typeof OTHER_KINDS)[number];

/** `strategy`: their runs. `start_left`: what is left of a start that they took back before it traded. */
type OfRuns = 'strategy' | 'start_left';

/** The person's own request, as the front door signed it. */
type Forwarded = Readonly<Record<string, string>>;

/** `isOnItsWay`: it is turned off already, and something that had left before that may still open. */
export interface Acting {
  readonly id: string;
  readonly isOnItsWay: boolean;
}

/** One kind of thing that sends orders of a person's without them. */
export interface Other {
  readonly kind: OtherKind;
  /** What of it may still open something now. */
  readonly on: (principal: Principal) => Promise<readonly Acting[]>;
  readonly stop: (principal: Principal, id: string) => Promise<unknown>;
}

export interface EverythingNow {
  /** Nothing of this person's acts by itself any more, and every part of that was read back. */
  readonly isOff: boolean;
  /** The same without their payments, which go on after a stop. */
  readonly tradesNothing: boolean;
  readonly hasAssistantAccess: boolean;
  readonly runs: readonly RunNow[];
  readonly others: readonly (Acting & { readonly kind: OtherKind; readonly trades: boolean })[];
  /** Kinds that could not be read. Something of them may still trade. */
  readonly unread: readonly (OtherKind | StillKind | OfRuns)[];
  /** What was not ended, because only the person can. */
  readonly stillActs: readonly StillActs[];
}

const warn = (kind: OtherKind | StillKind | OfRuns | 'orders', error: unknown) =>
  process.stderr.write(
    logLine({ level: 'warn', msg: 'trade.everything_off.failed', kind, message: error instanceof Error ? error.message : String(error) }),
  );

/**
 * Everything that trades for a person without them, on one switch. It only ever turns things off, and says what stands after that by reading it
 * again. So a press whose answer was lost is simply made again. Stops and targets stay: they get a person out, and none of them opens anything.
 */
export class EverythingOff {
  constructor(
    private readonly deps: {
      readonly runs: Pick<LiveRuns, 'all' | 'going'> | null;
      readonly paired: (userId: string, stop: boolean) => Promise<readonly string[]>;
      readonly others: readonly Other[];
      readonly byItself: Pick<ByItself, 'off' | 'left'>;
      readonly still: readonly AsksStill[];
    },
  ) {}

  now(principal: Principal, forwarded: Forwarded): Promise<EverythingNow> {
    return this.look(principal, null, forwarded);
  }

  stop(principal: Principal, how: { readonly closes: boolean }, forwarded: Forwarded): Promise<EverythingNow> {
    return this.look(principal, how, forwarded);
  }

  private async look(principal: Principal, stops: { readonly closes: boolean } | null, forwarded: Forwarded): Promise<EverythingNow> {
    // Before anything else is done or asked: from here on nothing leaves that was decided before, also when the rest of this takes long or fails.
    if (stops) await this.deps.byItself.off(principal.userId, null).catch((error: unknown) => warn('orders', error));
    const asked = Promise.all(this.deps.still.map((one) => this.still(one, forwarded)));
    // Stop the identity grant as well as local orders. Failure in either service must not prevent stops in the other.
    const [ended, found, ...before] = await Promise.all([
      stops ? this.connections(principal.userId, true) : [],
      this.ofRuns(async () => this.deps.runs?.all(principal, stops) ?? []),
      ...this.deps.others.map((other) => (stops ? this.stopEach(principal, other) : [])),
    ]);
    // A start that was on its way at the press can begin while the others are being stopped. It is stopped as well.
    const stopped = stops && found ? await this.withNew(principal, found, stops) : found;
    const signed = await this.signed(principal, stops !== null);
    const others = await Promise.all(
      this.deps.others.map((other, at) => this.other(principal, other, { before: before[at] ?? null, signed })),
    );
    const still = await asked;
    // The last thing that is read before anybody says "off": whatever began since then trades, and is named.
    const final = stopped && (await this.withNew(principal, stopped, null));
    const runs = final ?? [];
    const stillActs = still.flatMap(({ acts }) => acts);
    const areOff = (which: (kind: StillKind) => boolean) =>
      still.every(({ kind, known, acts }) => !which(kind) || (known && acts.length === 0));
    const notRead: (OtherKind | OfRuns)[] = others.flatMap(({ kind, all }) => (all === null ? [kind] : []));
    if (final === null) notRead.push('strategy');
    if (runs.some(({ left }) => left !== null && isLeftUnread(left))) notRead.push('start_left');
    const read = others.flatMap(({ kind, all }) => (all ?? []).map((one) => ({ kind, ...one })));
    const remaining = await this.connections(principal.userId, false);
    if (ended === null || remaining === null) notRead.push('assistant');
    // A proposal or invitation is a connection, never an order.
    const hasAssistantAccess = !!remaining?.length;
    const leftOfRuns = (signed ?? []).filter(
      ({ sender, id }) => sender === 'strategy' && !runs.some((one) => one.runId === id && one.trades),
    );
    const hereIsOff =
      signed !== null &&
      leftOfRuns.length === 0 &&
      notRead.length === 0 &&
      [...runs, ...read].every((one) => !one.trades) &&
      runs.every((one) => one.isCertain);
    return {
      hasAssistantAccess,
      isOff: !hasAssistantAccess && hereIsOff && areOff(() => true) && !runs.some((one) => one.isLeft),
      tradesNothing: hereIsOff && areOff((kind) => kind !== 'payment' && kind !== 'signed'),
      runs,
      others: read,
      unread: [...notRead, ...still.flatMap(({ kind, known }) => (known ? [] : [kind]))],
      stillActs,
    };
  }

  private async connections(userId: string, stop: boolean) {
    try {
      return await this.deps.paired(userId, stop);
    } catch (error) {
      warn('assistant', error);
      return null;
    }
  }

  /** Null: nobody can say now what their runs do. That is said, and it holds up nothing else that is being stopped. */
  private async ofRuns(does: () => Promise<readonly RunNow[]>): Promise<readonly RunNow[] | null> {
    try {
      return await does();
    } catch (error) {
      warn('strategy', error);
      return null;
    }
  }

  /** These runs, and those that began since they were read. */
  private withNew(
    principal: Principal,
    known: readonly RunNow[],
    stops: { readonly closes: boolean } | null,
  ): Promise<readonly RunNow[] | null> {
    return this.ofRuns(async () => {
      const { runs } = this.deps;
      if (!runs) return known;
      const trades = new Set(known.filter((one) => one.trades).map(({ runId }) => runId));
      const began = (await runs.going(principal)).filter((runId) => !trades.has(runId));
      const read = (await Promise.all(began.map((runId) => runs.all(principal, stops, runId)))).flat();
      return [...known.filter(({ runId }) => !read.some((one) => one.runId === runId)), ...read];
    });
  }

  /** One that gives no answer is not known, never off. */
  private async still({ kind, ask }: AsksStill, forwarded: Forwarded) {
    try {
      return { kind, ...(await ask(forwarded)) };
    } catch (error) {
      warn(kind, error);
      return { kind, known: false, acts: [] };
    }
  }

  /** Turns off what of this kind is on, and says what that was. Null: it can't be read. */
  private async stopEach(principal: Principal, { kind, on, stop }: Other): Promise<readonly Acting[] | null> {
    try {
      const all = await on(principal);
      await Promise.all(all.map(({ id }) => stop(principal, id).catch((error: unknown) => warn(kind, error))));
      return all;
    } catch (error) {
      warn(kind, error);
      return null;
    }
  }

  /**
   * What had signed an order by itself that may still go through. `stops`: from here on nothing is signed that was decided before, whatever process
   * decided it, so what is read after this is all there can be. Null: that could not be written or read, and nobody may say "off".
   */
  private async signed({ userId }: Principal, stops: boolean): Promise<readonly Switch[] | null> {
    try {
      if (stops) await this.deps.byItself.off(userId, null);
      return await this.deps.byItself.left(userId);
    } catch (error) {
      warn('orders', error);
      return null;
    }
  }

  /** What of this kind may still open something, and what was turned off just now. A kind that fails holds up none of the others. */
  private async other(
    principal: Principal,
    { kind, on }: Other,
    { before, signed }: { readonly before: readonly Acting[] | null; readonly signed: readonly Switch[] | null },
  ) {
    if (before === null || signed === null) return { kind, all: null };
    try {
      const still = await on(principal);
      const left = signed.filter(({ sender, id }) => sender === kind && !still.some((one) => one.id === id));
      const after = [...still, ...left.map(({ id }) => ({ id, isOnItsWay: true }))].map((one) => ({ ...one, trades: true }));
      const isOff = before.filter(({ id }) => !after.some((one) => one.id === id));
      return { kind, all: [...isOff.map(({ id }) => ({ id, isOnItsWay: false, trades: false })), ...after] };
    } catch (error) {
      warn(kind, error);
      return { kind, all: null };
    }
  }
}
