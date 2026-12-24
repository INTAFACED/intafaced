import { TEMPLATE_KEYS } from '@intafaced/contracts/notify-call-schemas';

export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

const COMMON_FIELDS = ['brand', 'antiPhishingCode'] as const;
const CODE_FIELDS = ['code', 'expiresInMinutes'] as const;

const TEMPLATE_FIELDS: Readonly<Record<TemplateKey, readonly string[]>> = {
  recovery_code: [...COMMON_FIELDS, ...CODE_FIELDS],
  verification_code: [...COMMON_FIELDS, ...CODE_FIELDS],
  login_code: [...COMMON_FIELDS, ...CODE_FIELDS],
  registration_code: [...COMMON_FIELDS, ...CODE_FIELDS],
  security_notice: [...COMMON_FIELDS, 'eventSummary', 'occurredAt'],
  kyc_decision: [...COMMON_FIELDS, 'decision'],
};

export type TemplateRow = {
  readonly key: TemplateKey;
  readonly version: number;
  readonly subject: string;
  readonly body: string;
  readonly authorId: string;
  readonly approvalId: string;
  readonly createdAt: Date;
};

export interface TemplateStore {
  latest(): Promise<readonly TemplateRow[]>;
}

export type TemplateWire = {
  readonly key: TemplateKey;
  readonly fields: string[];
  readonly current: { version: number; subject: string; body: string; authorId: string; createdAt: string } | null;
};

export class MessageTemplates {
  constructor(private readonly store: TemplateStore) {}

  async list(): Promise<readonly TemplateWire[]> {
    const latest = new Map((await this.store.latest()).map((r) => [r.key, r]));
    return TEMPLATE_KEYS.map((key) => toWire(key, latest.get(key) ?? null));
  }
}

function toWire(key: TemplateKey, row: TemplateRow | null): TemplateWire {
  return {
    key,
    fields: [...TEMPLATE_FIELDS[key]],
    current: row
      ? { version: row.version, subject: row.subject, body: row.body, authorId: row.authorId, createdAt: row.createdAt.toISOString() }
      : null,
  };
}
export { TEMPLATE_KEYS };
