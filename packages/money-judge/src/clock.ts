import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { turned } from './turned.js';

const REAL = Date;
/**
 * The clock on the wall of one day. Months go by within a day of the judge, and then they do for everybody: for the network, for each service, for its database
 * and for the judge itself. All of them add what stands in one file to the real time. It never goes back, and never stands behind the network.
 */
export class DayClock {
  private readonly folder = mkdtempSync(join(tmpdir(), 'money-clock-'));
  readonly file = join(this.folder, 'ahead');
  private ahead = 0;
  constructor() {
    this.write();
  }
  get now(): number {
    return REAL.now() + this.ahead;
  }
  /** It is at least this late by now. */
  reaches(ms: number): void {
    if (ms <= this.now) return;
    this.ahead = Math.ceil(ms - REAL.now());
    this.write();
  }
  private write(): void {
    writeFileSync(`${this.file}.new`, String(this.ahead));
    renameSync(`${this.file}.new`, this.file);
  }
  end(): void {
    rmSync(this.folder, { recursive: true, force: true });
  }
  /** What a service of this day is started with. */
  get words(): readonly string[] {
    return ['--import', fileURLToPath(new URL('./turned-service.js', import.meta.url))];
  }
}

const days = new AsyncLocalStorage<DayClock>();
/** Whatever is done in there reads this clock. Several days can be played side by side, each with its own. */
export const by = <T>(clock: DayClock, work: () => Promise<T>): Promise<T> => days.run(clock, work);
/** For what a server hears: it isn't said by whom. */
export const sameClock = <A extends unknown[], R>(work: (...args: A) => R): ((...args: A) => R) => AsyncLocalStorage.bind(work);
export function turnHere(): void {
  globalThis.Date = turned(() => days.getStore()?.now ?? REAL.now());
}

/**
 * Has this database tell the time of the file that `judge.clock` names. Before it gets its tables, because those call `now()` by its number: Postgres never
 * looks at a new body of its own function, so there is a new one under the old name. Within a transaction the time stays the same, as the real one does.
 */
export async function turnDatabase(sql: Sql): Promise<void> {
  await sql.unsafe(`
    ALTER FUNCTION pg_catalog.now() RENAME TO judge_real_now;
    ALTER FUNCTION pg_catalog.clock_timestamp() RENAME TO judge_real_clock;
    CREATE FUNCTION pg_catalog.judge_ahead() RETURNS interval LANGUAGE plpgsql VOLATILE AS $$
      BEGIN
        IF coalesce(current_setting('judge.clock', true), '') = '' THEN RETURN interval '0'; END IF;
        RETURN pg_read_file(current_setting('judge.clock'))::float8 * interval '1 millisecond';
      END $$;
    CREATE FUNCTION pg_catalog.clock_timestamp() RETURNS timestamptz LANGUAGE plpgsql VOLATILE STRICT AS $$
      BEGIN RETURN pg_catalog.judge_real_clock() + pg_catalog.judge_ahead(); END $$;
    CREATE FUNCTION pg_catalog.now() RETURNS timestamptz LANGUAGE plpgsql STABLE STRICT AS $$
      BEGIN
        IF coalesce(current_setting('judge.at', true), '') = '' THEN
          PERFORM set_config('judge.at', (pg_catalog.judge_real_now() + pg_catalog.judge_ahead())::text, true);
        END IF;
        RETURN current_setting('judge.at')::timestamptz;
      END $$;`);
}
