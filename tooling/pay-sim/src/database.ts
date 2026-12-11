import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { assertTestDatabase } from '@intafaced/db';
import { CLEANUP_CONNECT_S, CLEANUP_DROP_MS, CREATE_DATABASE_MS, parseOptions } from './safety.js';

export class SimulationDatabase {
  readonly database = `pay_sim_${randomUUID().replaceAll('-', '')}_test`;
  private readonly admin: Sql;
  private client: Sql | undefined;
  private attemptedCreate = false;
  private closed = false;
  private closing: Promise<void> | undefined;

  constructor(private readonly adminUrl: string) {
    parseOptions([], { APP_ENV: process.env.APP_ENV, TEST_DATABASE_URL: adminUrl });
    this.admin = this.connect(adminUrl, false, { connect: 3, statement: CREATE_DATABASE_MS, lock: 1000 });
  }

  private connect(url: string, work = false, timeouts = { connect: 3, statement: 5000, lock: 1000 }): Sql {
    return postgres(url, {
      max: work ? 8 : 1,
      connect_timeout: timeouts.connect,
      idle_timeout: 1,
      connection: {
        statement_timeout: timeouts.statement,
        lock_timeout: timeouts.lock,
        ...(work ? { search_path: 'pay,public', application_name: this.database } : {}),
      },
      onnotice: () => undefined,
    });
  }

  private check(): void {
    if (this.closed) throw new Error('pay-sim deadline cancelled database setup');
  }

  async open(): Promise<Sql> {
    this.check();
    await assertTestDatabase(this.admin, 'pay-sim admin');
    this.check();
    this.attemptedCreate = true;
    await this.admin.unsafe(`CREATE DATABASE "${this.database}"`);
    this.check();
    const url = new URL(this.adminUrl);
    url.pathname = `/${this.database}`;
    this.client = this.connect(url.toString(), true);
    const sql = this.client;
    await assertTestDatabase(sql, 'pay-sim owned database');
    this.check();
    await sql.unsafe('CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS citext; CREATE SCHEMA pay');
    this.check();
    return sql;
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = this.cleanup();
    return this.closing;
  }

  private async cleanup(): Promise<void> {
    await Promise.allSettled([this.admin.end({ timeout: 0 }), this.client?.end({ timeout: 0 })]);
    if (!this.attemptedCreate) return;
    const cleanup = this.connect(this.adminUrl, false, { connect: CLEANUP_CONNECT_S, statement: CLEANUP_DROP_MS, lock: CLEANUP_DROP_MS });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        cleanup.unsafe(`DROP DATABASE IF EXISTS "${this.database}" WITH (FORCE)`),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => {
              void cleanup.end({ timeout: 0 });
              reject(new Error('pay-sim owned database cleanup deadline exceeded'));
            },
            CLEANUP_CONNECT_S * 1000 + CLEANUP_DROP_MS,
          );
        }),
      ]);
    } catch (error) {
      throw new Error('pay-sim could not confirm cleanup of its owned TEST DATA database', { cause: error });
    } finally {
      if (timer) clearTimeout(timer);
      await cleanup.end({ timeout: 0 });
    }
  }
}
