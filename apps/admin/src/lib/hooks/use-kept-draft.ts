'use client';
import { useEffect } from 'react';
import { browserDraftStorage, clearDraft, saveDraft, type DraftValues } from '../crm-drafts';

export type KeptDraft = { enquiryId: string; userId: string; revision: number; fields: Partial<DraftValues> | null };

export function useKeptDraft(draft: KeptDraft | null, paused: boolean, { record, base }: { record: unknown; base: unknown }): void {
  const signature = draft ? JSON.stringify(draft) : '';
  useEffect(() => {
    if (paused || !signature) return;
    const { enquiryId, userId, revision, fields } = JSON.parse(signature) as KeptDraft;
    const storage = browserDraftStorage();
    if (fields) saveDraft(storage, { enquiryId, userId, revision, fields });
    else clearDraft(storage, enquiryId);
  }, [signature, paused, record, base]);
}
