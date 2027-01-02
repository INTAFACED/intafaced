import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { add, DECIMALS, div, formatAmount, isZero, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';

export type Severity = 'info' | 'action' | 'critical';

export interface Notification {
  id: string;
  userId: string;
  kind: string;
  titleKey: string;
  bodyKey: string;
  params: Record<string, JsonValue>;
  href: string | null;
  severity: Severity;
  readAt: Date | null;
  sourceSubject: string;
  sourceIdempotencyKey: string;
  createdAt: Date;
}

export interface InsertNotificationInput {
  userId: string;
  kind: string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, JsonValue>;
  href?: string | null;
  severity?: Severity;
  sourceSubject: string;
  sourceIdempotencyKey: string;
  inboxHidden?: boolean;
}

/** What was told of an account that no longer stands: these messages, about this owner, since then. */
export interface GoneAccount {
  readonly userId: string;
  readonly owner: string;
  readonly since: Date;
  readonly sourceSubjects: readonly string[];
}

type Params = Record<string, JsonValue>;
/** One order fills in several messages. They have the same `order` in their params, and the newest one carries every fill of it. */
const orderOf = (params: Params | undefined): string | null => (typeof params?.order === 'string' ? params.order : null);
const partsOf = ({ fills }: Params): Params[] =>
  Array.isArray(fills) ? fills.filter((one): one is Params => typeof one === 'object' && one !== null && !Array.isArray(one)) : [];
const figure = (value: JsonValue | undefined) => (typeof value === 'string' ? parseAmount(value) : null);
/** The figures of the whole order, out of all its fills. Null: one of them doesn't say enough, and a sum without it would be wrong. */
function wholeOf(parts: readonly Params[], closes: boolean): Params | null {
  let [qty, worth, result, fee] = [ZERO, ZERO, ZERO, ZERO];
  let finest = 0;
  for (const part of parts) {
    const [size, price, made, paid] = [figure(part.qty), figure(part.price), figure(part.result), figure(part.fee)];
    if (size === null || price === null || (closes && (made === null || paid === null))) return null;
    finest = Math.max(finest, String(part.price).split('.')[1]?.length ?? 0);
    [qty, worth, result, fee] = [add(qty, size), add(worth, mul(size, price)), add(result, made ?? ZERO), add(fee, paid ?? ZERO)];
  }
  if (isZero(qty)) return null;
  const [first] = parts;
  const average = parts.every((one) => one.price === first?.price)
    ? String(first?.price)
    : // One place finer than the prices it is made of.
      formatAmount(roundTo(div(worth, qty), finest + 1));
  return { qty: formatAmount(qty), price: average, ...(closes ? { result: formatAmount(result), fee: formatAmount(fee) } : {}) };
}
function roundTo(value: Amount, places: number): Amount {
  const step = 10n ** BigInt(Math.max(0, DECIMALS - places));
  return ((value + step / 2n) / step) * step;
}
/** A message of an order that was told of before. */
export const GOES_ON = 'goesOn';
/** Every fill once, by its id: the same one can come again after a stop. The message says what the order did so far, not what its newest part did. */
function withEarlier(params: Params, earlier: readonly Params[]): Params {
  if (earlier.length === 0) return params;
  const all = new Map([...earlier.flatMap(partsOf), ...partsOf(params)].map((one) => [String(one.id), one]));
  const fills = [...all.values()].sort((a, b) => Number(a.at) - Number(b.at));
  return { ...params, ...wholeOf(fills, params.result !== undefined), fills, [GOES_ON]: true };
}

export interface ListQuery {
  userId: string;
  cursor?: string | null;
  limit: number;
  unreadOnly: boolean;
}

export interface ListResult {
  items: Notification[];
  nextCursor: string | null;
}

export interface NotifyStore {
  insert(input: InsertNotificationInput): Promise<{ inserted: boolean; notification: Notification | null }>;
  findBySource(userId: string, sourceSubject: string, sourceIdempotencyKey: string): Promise<Notification | null>;
  findById(userId: string, id: string): Promise<Notification | null>;
  list(query: ListQuery): Promise<ListResult>;
  unreadCount(userId: string): Promise<number>;
  markRead(userId: string, ids: readonly string[]): Promise<number>;
  markAllRead(userId: string): Promise<number>;
  insertSystemNotice(input: SystemNoticeInput): Promise<{ inserted: boolean }>;
  /** Takes them out of the inbox, and says how many. They stay in the record of what was sent. */
  hideGone(gone: GoneAccount): Promise<number>;
}

export type SystemNoticeInput = Omit<InsertNotificationInput, 'userId'>;

function dedupeKey(userId: string, sourceSubject: string, sourceIdempotencyKey: string): string {
  return `${userId}\0${sourceSubject}\0${sourceIdempotencyKey}`;
}

export class MemoryNotifyStore implements NotifyStore {
  private readonly byId = new Map<string, Notification>();
  private readonly byDedupe = new Map<string, string>();
  private readonly hidden = new Set<string>();
  private readonly systemNotices = new Map<string, Notification>();
  private readonly systemDedupe = new Set<string>();
  private readonly systemReads = new Map<string, Date>();

  async insertSystemNotice(input: SystemNoticeInput): Promise<{ inserted: boolean }> {
    const key = `${input.sourceSubject}\0${input.sourceIdempotencyKey}`;
    if (this.systemDedupe.has(key)) return { inserted: false };
    this.systemDedupe.add(key);
    const id = randomUUID();
    this.systemNotices.set(id, {
      id,
      userId: '',
      kind: input.kind,
      titleKey: input.titleKey,
      bodyKey: input.bodyKey,
      params: input.params ?? {},
      href: input.href ?? null,
      severity: input.severity ?? 'info',
      readAt: null,
      sourceSubject: input.sourceSubject,
      sourceIdempotencyKey: input.sourceIdempotencyKey,
      createdAt: new Date(),
    });
    return { inserted: true };
  }

  private inboxRows(userId: string): Notification[] {
    const own = [...this.byId.values()].filter((r) => r.userId === userId && !this.hidden.has(r.id));
    const shared = [...this.systemNotices.values()].map((n) => ({
      ...n,
      userId,
      readAt: this.systemReads.get(`${n.id}\0${userId}`) ?? null,
    }));
    return [...own, ...shared];
  }

  async insert(input: InsertNotificationInput): Promise<{ inserted: boolean; notification: Notification | null }> {
    const key = dedupeKey(input.userId, input.sourceSubject, input.sourceIdempotencyKey);
    if (this.byDedupe.has(key)) {
      return { inserted: false, notification: null };
    }
    const order = orderOf(input.params);
    const earlier =
      order === null
        ? []
        : [...this.byId.values()].filter(
            (r) => r.userId === input.userId && r.sourceSubject === input.sourceSubject && orderOf(r.params) === order,
          );
    const params = input.params ?? {};
    const row: Notification = {
      id: randomUUID(),
      userId: input.userId,
      kind: input.kind,
      titleKey: input.titleKey,
      bodyKey: input.bodyKey,
      params:
        order === null
          ? params
          : withEarlier(
              params,
              earlier.map((r) => r.params),
            ),
      href: input.href ?? null,
      severity: input.severity ?? 'info',
      readAt: null,
      sourceSubject: input.sourceSubject,
      sourceIdempotencyKey: input.sourceIdempotencyKey,
      createdAt: new Date(),
    };
    this.byId.set(row.id, row);
    this.byDedupe.set(key, row.id);
    if (input.inboxHidden) this.hidden.add(row.id);
    for (const one of earlier) {
      this.hidden.add(one.id);
      const { fills: _moved, ...rest } = one.params;
      this.byId.set(one.id, { ...one, params: rest });
    }
    return { inserted: true, notification: row };
  }

  async hideGone({ userId, owner, since, sourceSubjects }: GoneAccount): Promise<number> {
    const gone = this.inboxRows(userId).filter(
      (r) =>
        sourceSubjects.includes(r.sourceSubject) &&
        r.createdAt >= since &&
        (r.sourceIdempotencyKey.includes(owner) || !r.sourceIdempotencyKey.includes('0x')),
    );
    for (const { id } of gone) this.hidden.add(id);
    return gone.length;
  }

  async findBySource(userId: string, sourceSubject: string, sourceIdempotencyKey: string): Promise<Notification | null> {
    const id = this.byDedupe.get(dedupeKey(userId, sourceSubject, sourceIdempotencyKey));
    return id ? (this.byId.get(id) ?? null) : null;
  }

  async findById(userId: string, id: string): Promise<Notification | null> {
    const row = this.byId.get(id);
    if (row) return row.userId === userId ? row : null;
    return this.inboxRows(userId).find((r) => r.id === id) ?? null;
  }

  async list(query: ListQuery): Promise<ListResult> {
    let rows = this.inboxRows(query.userId);
    if (query.unreadOnly) rows = rows.filter((r) => r.readAt === null);
    rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

    if (query.cursor) {
      const cursor = this.inboxRows(query.userId).find((r) => r.id === query.cursor);
      if (!cursor) return { items: [], nextCursor: null };
      rows = rows.filter(
        (r) =>
          r.createdAt.getTime() < cursor.createdAt.getTime() || (r.createdAt.getTime() === cursor.createdAt.getTime() && r.id < cursor.id),
      );
    }

    const page = rows.slice(0, query.limit);
    const nextCursor = rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null;
    return { items: page, nextCursor };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.inboxRows(userId).filter((r) => r.readAt === null).length;
  }

  async markRead(userId: string, ids: readonly string[]): Promise<number> {
    let n = 0;
    const now = new Date();
    for (const id of ids) {
      if (this.systemNotices.has(id)) {
        const k = `${id}\0${userId}`;
        if (!this.systemReads.has(k)) {
          this.systemReads.set(k, now);
          n += 1;
        }
        continue;
      }
      const row = this.byId.get(id);
      if (!row || row.userId !== userId) continue;
      if (row.readAt === null) {
        row.readAt = now;
        n += 1;
      }
    }
    return n;
  }

  async markAllRead(userId: string): Promise<number> {
    let n = 0;
    const now = new Date();
    for (const row of this.byId.values()) {
      if (row.userId !== userId || row.readAt !== null) continue;
      row.readAt = now;
      n += 1;
    }
    for (const id of this.systemNotices.keys()) {
      const k = `${id}\0${userId}`;
      if (this.systemReads.has(k)) continue;
      this.systemReads.set(k, now);
      n += 1;
    }
    return n;
  }
}

type PgRow = {
  id: string;
  user_id: string;
  kind: string;
  title_key: string;
  body_key: string;
  params: Record<string, JsonValue> | string | null;
  href: string | null;
  severity: Severity;
  read_at: Date | null;
  source_subject: string;
  source_idempotency_key: string;
  created_at: Date;
};

function paramsFromPg(value: Record<string, JsonValue> | string | null): Record<string, JsonValue> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, JsonValue>) : {};
    } catch {
      return {};
    }
  }
  return value ?? {};
}

function fromPg(row: PgRow): Notification {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    titleKey: row.title_key,
    bodyKey: row.body_key,
    params: paramsFromPg(row.params),
    href: row.href,
    severity: row.severity,
    readAt: row.read_at,
    sourceSubject: row.source_subject,
    sourceIdempotencyKey: row.source_idempotency_key,
    createdAt: row.created_at,
  };
}

export class PostgresNotifyStore implements NotifyStore {
  constructor(private readonly sql: Sql) {}

  async insert(input: InsertNotificationInput): Promise<{ inserted: boolean; notification: Notification | null }> {
    const { userId, sourceSubject, params = {} } = input;
    const order = orderOf(params);
    if (order === null) return this.write(this.sql, input);
    return this.sql.begin(async (tx) => {
      // Two messages of one order at the same time would each miss the other's fills.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}:${order}`}, 0))`;
      const earlier = await tx<Array<Pick<PgRow, 'params'>>>`
        SELECT params FROM notify.notifications
         WHERE user_id = ${userId} AND source_subject = ${sourceSubject} AND params->>'order' = ${order}
      `;
      const all = withEarlier(
        params,
        earlier.map((row) => paramsFromPg(row.params)),
      );
      const result = await this.write(tx, { ...input, params: all });
      // The newest one holds every fill, so an order of hundreds of pieces isn't written down hundreds of times.
      if (result.notification)
        await tx`
          UPDATE notify.notifications SET inbox_hidden = true, params = params - 'fills'
           WHERE user_id = ${userId} AND source_subject = ${sourceSubject} AND params->>'order' = ${order}
             AND id <> ${result.notification.id}
        `;
      return result;
    });
  }

  async hideGone({ userId, owner, since, sourceSubjects }: GoneAccount): Promise<number> {
    const gone = await this.sql`
      UPDATE notify.notifications SET inbox_hidden = true
       WHERE user_id = ${userId}
         AND source_subject = ANY(${[...sourceSubjects]})
         AND created_at >= ${since}
         AND (position(${owner} IN source_idempotency_key) > 0 OR position('0x' IN source_idempotency_key) = 0)
         AND NOT inbox_hidden
    `;
    return gone.count;
  }

  private async write(
    sql: Sql | TransactionSql,
    input: InsertNotificationInput,
  ): Promise<{ inserted: boolean; notification: Notification | null }> {
    const params = JSON.stringify(input.params ?? {});
    const severity = input.severity ?? 'info';
    const href = input.href ?? null;

    const rows = await sql<PgRow[]>`
      INSERT INTO notify.notifications (
        user_id, kind, title_key, body_key, params, href, severity,
        source_subject, source_idempotency_key, inbox_hidden
      ) VALUES (
        ${input.userId},
        ${input.kind},
        ${input.titleKey},
        ${input.bodyKey},
        ${params}::text::jsonb,
        ${href},
        ${severity},
        ${input.sourceSubject},
        ${input.sourceIdempotencyKey},
        ${input.inboxHidden ?? false}
      )
      ON CONFLICT (user_id, source_subject, source_idempotency_key) DO NOTHING
      RETURNING
        id, user_id, kind, title_key, body_key, params, href, severity,
        read_at, source_subject, source_idempotency_key, created_at
    `;

    if (rows.length === 0) return { inserted: false, notification: null };
    return { inserted: true, notification: fromPg(rows[0]!) };
  }

  async findBySource(userId: string, sourceSubject: string, sourceIdempotencyKey: string): Promise<Notification | null> {
    const rows = await this.sql<PgRow[]>`
      SELECT id, user_id, kind, title_key, body_key, params, href, severity,
             read_at, source_subject, source_idempotency_key, created_at
      FROM notify.notifications
      WHERE user_id = ${userId}
        AND source_subject = ${sourceSubject}
        AND source_idempotency_key = ${sourceIdempotencyKey}
      LIMIT 1
    `;
    return rows[0] ? fromPg(rows[0]) : null;
  }

  private ownNotices(userId: string, shownOnly: boolean) {
    const shown = shownOnly ? this.sql`AND NOT inbox_hidden` : this.sql``;
    return this.sql`
      SELECT id, user_id, kind, title_key, body_key, params, href, severity,
             read_at, source_subject, source_idempotency_key, created_at
        FROM notify.notifications
       WHERE user_id = ${userId} ${shown}
    `;
  }

  private everybodysNotices(userId: string) {
    return this.sql`
      SELECT s.id, ${userId}::text AS user_id, s.kind, s.title_key, s.body_key, s.params, s.href, s.severity,
             r.read_at, s.source_subject, s.source_idempotency_key, s.created_at
        FROM notify.system_notices s
        LEFT JOIN notify.system_notice_reads r ON r.notice_id = s.id AND r.user_id = ${userId}
    `;
  }

  private inbox(userId: string, shownOnly = false) {
    return this.sql`${this.ownNotices(userId, shownOnly)} UNION ALL ${this.everybodysNotices(userId)}`;
  }

  async insertSystemNotice(input: SystemNoticeInput): Promise<{ inserted: boolean }> {
    const params = JSON.stringify(input.params ?? {});
    const rows = await this.sql<Array<{ id: string }>>`
      INSERT INTO notify.system_notices (
        kind, title_key, body_key, params, href, severity, source_subject, source_idempotency_key
      ) VALUES (
        ${input.kind}, ${input.titleKey}, ${input.bodyKey}, ${params}::text::jsonb,
        ${input.href ?? null}, ${input.severity ?? 'info'}, ${input.sourceSubject}, ${input.sourceIdempotencyKey}
      )
      ON CONFLICT (source_subject, source_idempotency_key) DO NOTHING
      RETURNING id
    `;
    return { inserted: rows.length > 0 };
  }

  async findById(userId: string, id: string): Promise<Notification | null> {
    const rows = await this.sql<PgRow[]>`
      WITH inbox AS (${this.inbox(userId)})
      SELECT * FROM inbox WHERE id = ${id} LIMIT 1
    `;
    return rows[0] ? fromPg(rows[0]) : null;
  }

  async list(query: ListQuery): Promise<ListResult> {
    const limit = query.limit;

    const unread = query.unreadOnly ? this.sql`AND read_at IS NULL` : this.sql``;
    const last = query.cursor
      ? this
          .sql`WITH last AS MATERIALIZED (SELECT created_at, id FROM (${this.inbox(query.userId, true)}) inbox WHERE id = ${query.cursor})`
      : this.sql``;
    const after = query.cursor ? this.sql`AND (created_at, id) < (SELECT created_at, id FROM last)` : this.sql``;
    const newest = this.sql`ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`;
    // Each half gives no more than this page needs, so that the newest are found by the index and the rest of the inbox is never sorted.
    const half = (notices: ReturnType<typeof this.ownNotices>) =>
      this.sql`(SELECT * FROM (${notices}) half WHERE true ${unread} ${after} ${newest})`;
    const rows = await this.sql<PgRow[]>`
      ${last}
      SELECT id, user_id, kind, title_key, body_key, params, href, severity,
             read_at, source_subject, source_idempotency_key, created_at
        FROM (${half(this.ownNotices(query.userId, true))} UNION ALL ${half(this.everybodysNotices(query.userId))}) inbox
       ${newest}
    `;

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).map(fromPg);
    return { items: page, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null };
  }

  async unreadCount(userId: string): Promise<number> {
    const rows = await this.sql<Array<{ n: string }>>`
      WITH inbox AS (${this.inbox(userId, true)})
      SELECT count(*)::text AS n FROM inbox WHERE read_at IS NULL
    `;
    return Number(rows[0]?.n ?? 0);
  }

  async markRead(userId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const list = ids as unknown as string[];
    const own = await this.sql<Array<{ id: string }>>`
      UPDATE notify.notifications
      SET read_at = now()
      WHERE user_id = ${userId}
        AND id = ANY(${list}::uuid[])
        AND read_at IS NULL
      RETURNING id
    `;
    const shared = await this.sql<Array<{ notice_id: string }>>`
      INSERT INTO notify.system_notice_reads (notice_id, user_id)
      SELECT id, ${userId} FROM notify.system_notices WHERE id = ANY(${list}::uuid[])
      ON CONFLICT (notice_id, user_id) DO NOTHING
      RETURNING notice_id
    `;
    return own.length + shared.length;
  }

  async markAllRead(userId: string): Promise<number> {
    const own = await this.sql<Array<{ id: string }>>`
      UPDATE notify.notifications
      SET read_at = now()
      WHERE user_id = ${userId}
        AND read_at IS NULL
      RETURNING id
    `;
    const shared = await this.sql<Array<{ notice_id: string }>>`
      INSERT INTO notify.system_notice_reads (notice_id, user_id)
      SELECT id, ${userId} FROM notify.system_notices
      ON CONFLICT (notice_id, user_id) DO NOTHING
      RETURNING notice_id
    `;
    return own.length + shared.length;
  }
}
