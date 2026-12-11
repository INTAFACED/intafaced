import type { Sql } from 'postgres';
import { z } from 'zod';
import { onboardingDraftFieldsSchema, onboardingDraftSchema, onboardingDraftSaveInputSchema } from '@intafaced/contracts/pay-call-schemas';

export type OnboardingDraftFields = z.infer<typeof onboardingDraftFieldsSchema>;

export type OnboardingDraft = z.infer<typeof onboardingDraftSchema>;

interface DraftRow {
  fields: unknown;
  updated_at: Date;
}

const view = (row: DraftRow | undefined): OnboardingDraft => {
  const parsed = onboardingDraftFieldsSchema.safeParse(row?.fields);
  if (!row || !parsed.success || Object.values(parsed.data).every((value) => value.trim() === '')) return null;
  return { fields: parsed.data, updatedAt: row.updated_at.toISOString() };
};

export class OnboardingDraftStore {
  constructor(private readonly sql: Sql) {}

  async get(userId: string): Promise<OnboardingDraft> {
    const [row] = await this.sql<DraftRow[]>`
      SELECT fields, updated_at FROM pay.merchant_onboarding_drafts WHERE user_id = ${userId}`;
    return view(row);
  }

  async save(userId: string, fields: OnboardingDraftFields, seq: number): Promise<OnboardingDraft> {
    const [row] = await this.sql<DraftRow[]>`
      INSERT INTO pay.merchant_onboarding_drafts (user_id, fields, client_seq, updated_at)
      VALUES (${userId}, ${this.sql.json(fields)}, ${seq}, now())
      ON CONFLICT (user_id) DO UPDATE SET fields = EXCLUDED.fields, client_seq = EXCLUDED.client_seq, updated_at = now()
        WHERE pay.merchant_onboarding_drafts.client_seq < EXCLUDED.client_seq
      RETURNING fields, updated_at`;
    return row ? view(row) : this.get(userId);
  }

  async clear(userId: string): Promise<void> {
    await this.sql`DELETE FROM pay.merchant_onboarding_drafts WHERE user_id = ${userId}`;
  }
}
export { onboardingDraftFieldsSchema, onboardingDraftSaveInputSchema };
