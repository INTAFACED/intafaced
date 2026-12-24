import type { Sql } from 'postgres';
import { TEMPLATE_KEYS, type TemplateKey, type TemplateRow, type TemplateStore } from './templates.js';

type Pg = {
  template_key: string;
  version: number;
  subject: string;
  body: string;
  author_id: string;
  approval_id: string;
  created_at: Date;
};

function asKey(value: string): TemplateKey {
  if (!(TEMPLATE_KEYS as readonly string[]).includes(value)) throw new Error(`notify.template_corrupt:${value}`);
  return value as TemplateKey;
}

function fromPg(row: Pg): TemplateRow {
  return {
    key: asKey(row.template_key),
    version: row.version,
    subject: row.subject,
    body: row.body,
    authorId: row.author_id,
    approvalId: row.approval_id,
    createdAt: row.created_at,
  };
}

const COLUMNS = 'template_key, version, subject, body, author_id, approval_id, created_at';

export class PostgresTemplateStore implements TemplateStore {
  constructor(private readonly sql: Sql) {}

  async latest(): Promise<readonly TemplateRow[]> {
    const rows = await this.sql<Pg[]>`
      SELECT DISTINCT ON (template_key) ${this.sql.unsafe(COLUMNS)}
      FROM notify.message_templates ORDER BY template_key, version DESC
    `;
    return rows.map(fromPg);
  }
}
