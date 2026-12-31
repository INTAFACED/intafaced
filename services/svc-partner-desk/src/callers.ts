import type { FastifyRequest } from 'fastify';
import { callerOf } from '@intafaced/feature-kit';
import type { Context } from './context.js';
import { Refusal } from './errors.js';

/** How often each caller came in this minute. Only here in the process: two copies run side by side for moments, and then it is twice as much. */
export class PerMinute {
  private minute = -1;
  private counts = new Map<string, number>();
  constructor(
    private readonly most: number,
    private readonly now: () => number = () => performance.now(),
  ) {}
  /** 0: go on. Otherwise the seconds until the next minute begins. */
  take(key: string): number {
    const now = this.now();
    const minute = Math.floor(now / 60_000);
    if (minute !== this.minute) this.counts = new Map();
    this.minute = minute;
    const count = (this.counts.get(key) ?? 0) + 1;
    if (count <= this.most) this.counts.set(key, count);
    return count <= this.most ? 0 : Math.ceil(((minute + 1) * 60_000 - now) / 1_000);
  }
}

/** For the calls that need no sign-in: each writes a row or looks for one, and anybody can send them. */
export function openCalls(ctx: Context): (req: FastifyRequest) => void {
  const calls = new PerMinute(ctx.env.PARTNER_DESK_OPEN_CALLS_PER_MINUTE);
  return (req) => {
    const seconds = calls.take(callerOf(req, ctx.env.PARTNER_DESK_FRONT_DOOR));
    if (seconds > 0)
      throw new Refusal(
        'caller.too_many_requests',
        `Too many requests came from your address this minute. Try again in ${seconds} seconds.`,
      );
  };
}
