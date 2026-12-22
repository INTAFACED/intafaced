import type { Sql } from 'postgres';
import type { OutreachPublicSettings } from '@intafaced/contracts';

export interface PublicSettingsBook {
  get(): Promise<OutreachPublicSettings>;
}

const blank = (): OutreachPublicSettings => ({ joinUrl: null, partnerTerms: null, appStoreUrl: null, revision: 0, updatedAt: null });

type Row = {
  join_url: string | null;
  partner_terms: string | null;
  app_store_url: string | null;
  revision: number;
  updated_at: Date | string | null;
};

const fromRow = (row: Row | undefined): OutreachPublicSettings =>
  row
    ? {
        joinUrl: row.join_url,
        partnerTerms: row.partner_terms,
        appStoreUrl: row.app_store_url,
        revision: row.revision,
        updatedAt: row.updated_at === null ? null : new Date(row.updated_at).toISOString(),
      }
    : blank();

export class SqlPublicSettingsBook implements PublicSettingsBook {
  constructor(private readonly sql: Sql) {}

  async get(): Promise<OutreachPublicSettings> {
    const rows = await this.sql<Row[]>`SELECT join_url, partner_terms, app_store_url, revision, updated_at FROM ops.public_settings`;
    return fromRow(rows[0]);
  }
}
