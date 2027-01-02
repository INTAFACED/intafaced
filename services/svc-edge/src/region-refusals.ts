import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

interface Refused {
  readonly at: Date;
  readonly region: string;
  readonly code: string;
  readonly requestId: string;
}
interface Line {
  /** The minute it began in. */
  readonly at: string;
  readonly region: string;
  readonly code: string;
  /** The first request of that minute. The edge's own log has the same id, and never the region. */
  readonly requestId: string;
  times: number;
}

/**
 * From which listed countries somebody was refused, when and how often. Private: one file a day on the edge's own disk, for whoever answers for it,
 * and nothing in it says who it was. One line counts a country for a minute, so that a flood of requests fills no disk.
 */
export class RegionRefusals {
  private readonly open = new Map<string, Line>();
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly failed: (err: unknown) => void,
  ) {}

  note({ at, region, code, requestId }: Refused): void {
    const minute = `${at.toISOString().slice(0, 16)}:00Z`;
    const country = /^[A-Z]{2}$/.test(region) ? region : 'unknown';
    const key = `${minute} ${country} ${code}`;
    const known = this.open.get(key);
    if (known) known.times++;
    else this.open.set(key, { at: minute, region: country, code, requestId, times: 1 });
  }

  /** Writes the minutes that are over, or everything when the edge stops. What couldn't be written waits for the next time. */
  flush(now: Date | 'everything' = new Date()): Promise<void> {
    this.writing = this.writing.then(() => this.write(now)).catch(this.failed);
    return this.writing;
  }

  private async write(now: Date | 'everything'): Promise<void> {
    const current = now === 'everything' ? null : `${now.toISOString().slice(0, 16)}:00Z`;
    const days = new Map<string, [string, Line][]>();
    for (const one of this.open) {
      if (one[1].at === current) continue;
      const day = one[1].at.slice(0, 10);
      days.set(day, [...(days.get(day) ?? []), one]);
    }
    if (days.size === 0) return;
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    for (const [day, lines] of days) {
      await appendFile(join(this.dir, `${day}.jsonl`), lines.map(([, line]) => `${JSON.stringify(line)}\n`).join(''), { mode: 0o600 });
      for (const [key] of lines) this.open.delete(key);
    }
  }
}
