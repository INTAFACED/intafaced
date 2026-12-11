import { useRef, useState } from 'react';
import { useResource } from '../../../../../shared/resource';
import { useLifetime } from '../../../../../shared/lifetime';
import { useEventListener } from '../../../../../shared/outside';
import type { PortalApi } from '../../api';
import { emptyBusiness, type BusinessForm } from '../model';

const DRAFT_SAVE_DELAY_MS = 400;

export function useBusinessDraft(portal: PortalApi, enabled: boolean) {
  const draft = useResource(
    (s) => (enabled ? portal.onboardingDraft(s) : Promise.resolve({ ok: true as const, data: null })),
    `portal:onboarding-draft:${enabled ? 'open' : 'off'}`,
  );
  const [form, setFormState] = useState<BusinessForm>(emptyBusiness);
  const [unsaved, setUnsaved] = useState(false);
  const touched = useRef(false);
  const latest = useRef<{ fields: BusinessForm; seq: number } | null>(null);
  const sentSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(Date.now());

  const stored = draft.resource.status === 'ready' ? draft.resource.data : null;
  const [filledFrom, setFilledFrom] = useState<typeof stored>(null);
  if (stored && stored !== filledFrom) {
    setFilledFrom(stored);
    if (!touched.current) setFormState({ ...emptyBusiness, ...stored.fields });
  }

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = latest.current;
    if (!next || next.seq <= sentSeq.current) return;
    sentSeq.current = next.seq;
    void portal
      .saveOnboardingDraft(next.fields, next.seq)
      .then((result) => {
        if (result.ok && latest.current?.seq === next.seq) setUnsaved(false);
      })
      .catch(() => undefined);
  };

  useEventListener(enabled && typeof window !== 'undefined' ? window : null, 'pagehide', flush);
  useEventListener(enabled && typeof window !== 'undefined' ? window : null, 'beforeunload', flush);
  useLifetime(flush, String(enabled));

  const setForm = (fields: BusinessForm) => {
    touched.current = true;
    setFormState(fields);
    if (!enabled) return;
    seq.current = Math.max(seq.current + 1, Date.now());
    latest.current = { fields, seq: seq.current };
    setUnsaved(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
  };

  return { form, setForm, unsaved };
}
