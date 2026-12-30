import type { Principal } from '@intafaced/auth';
import type { LiveRuns, RunNow } from './live-runs.js';

export const OTHER_KINDS = ['recurring_buy', 'order_in_parts', 'agent_plan', 'assistant'] as const;
export type OtherKind = (typeof OTHER_KINDS)[number];

/** One kind of thing that sends orders of a person's without them. */
export interface Other {
  readonly kind: OtherKind;
  /** What of it may still open something now. */
  readonly on: (principal: Principal) => Promise<readonly string[]>;
  readonly stop: (principal: Principal, id: string) => Promise<unknown>;
}

export interface EverythingNow {
  /** Nothing of this person's opens anything by itself any more, and every part of that was read back. */
  readonly isOff: boolean;
  readonly runs: readonly RunNow[];
  readonly others: readonly { readonly kind: OtherKind; readonly id: string; readonly trades: boolean }[];
  /** Kinds that could not be read. Something of them may still trade. */
  readonly unread: readonly OtherKind[];
}

const warn = (kind: OtherKind, error: unknown) =>
  process.stderr.write(
    `${JSON.stringify({ level: 'warn', msg: 'trade.everything_off.failed', kind, message: error instanceof Error ? error.message : String(error) })}\n`,
  );

/**
 * Everything that trades for a person without them, on one switch. It only ever turns things off, and says what stands after that by reading it
 * again. So a press whose answer was lost is simply made again. Stops and targets stay: they get a person out, and none of them opens anything.
 */
export class EverythingOff {
  constructor(private readonly deps: { readonly runs: Pick<LiveRuns, 'all'> | null; readonly others: readonly Other[] }) {}

  now(principal: Principal): Promise<EverythingNow> {
    return this.look(principal, null);
  }

  stop(principal: Principal, how: { readonly closes: boolean }): Promise<EverythingNow> {
    return this.look(principal, how);
  }

  private async look(principal: Principal, stops: { readonly closes: boolean } | null): Promise<EverythingNow> {
    const [runs, ...others] = await Promise.all([
      this.deps.runs?.all(principal, stops) ?? [],
      ...this.deps.others.map((other) => this.other(principal, other, stops !== null)),
    ]);
    const unread = others.flatMap(({ kind, all }) => (all === null ? [kind] : []));
    const read = others.flatMap(({ kind, all }) => (all ?? []).map((one) => ({ kind, ...one })));
    return {
      isOff: unread.length === 0 && [...runs, ...read].every((one) => !one.trades) && runs.every((one) => one.isCertain),
      runs,
      others: read,
      unread,
    };
  }

  /** What was on before, and whether it still is. A kind that fails holds up none of the others. */
  private async other(principal: Principal, { kind, on, stop }: Other, stops: boolean) {
    try {
      const before = await on(principal);
      if (!stops || before.length === 0) return { kind, all: before.map((id) => ({ id, trades: true })) };
      await Promise.all(before.map((id) => stop(principal, id).catch((error: unknown) => warn(kind, error))));
      const after = await on(principal);
      return { kind, all: [...new Set([...before, ...after])].map((id) => ({ id, trades: after.includes(id) })) };
    } catch (error) {
      warn(kind, error);
      return { kind, all: null };
    }
  }
}
