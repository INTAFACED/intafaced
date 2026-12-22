import { useState, type FormEvent } from 'react';
import { Field } from '@intafaced/ui/lit';
import { boundsFor, draftOf, filtersOf, isBadBound, type BoundKey, type Draft, type ScreenFilters } from './model';
import { screenerCopy } from './screener-copy';

export function useFilterDraft(start: ScreenFilters, apply: (filters: ScreenFilters) => void) {
  const { t } = screenerCopy.useCopy();
  const [draft, setDraft] = useState<Draft>(() => draftOf(start));
  const [bad, setBad] = useState<string | null>(null);
  return {
    draft,
    setDraft,
    bad,
    submit: (event: FormEvent) => {
      event.preventDefault();
      const wrong = boundsFor(draft.kind).find((key) => isBadBound(draft[key]));
      setBad(wrong ? t('badBound', { label: t(wrong), value: draft[wrong] }) : null);
      if (!wrong) apply(filtersOf(draft));
    },
  };
}

const HINTS: Record<BoundKey, 'hint_percent' | 'hint_funding' | 'hint_amount' | 'hint_price'> = {
  changeMin: 'hint_percent',
  changeMax: 'hint_percent',
  volumeMin: 'hint_amount',
  lastMin: 'hint_price',
  lastMax: 'hint_price',
  fundingMin: 'hint_funding',
  fundingMax: 'hint_funding',
  openInterestMin: 'hint_amount',
};

export function BoundFields({
  bounds,
  hints = false,
  draft,
  setDraft,
}: {
  bounds: readonly BoundKey[];
  hints?: boolean;
  draft: Draft;
  setDraft: (next: Draft) => void;
}) {
  const { t } = screenerCopy.useCopy();
  return bounds.map((key) => (
    <Field
      key={key}
      label={t(key)}
      aria-label={t(key)}
      {...(hints ? { placeholder: t(HINTS[key]), autoComplete: 'off' } : {})}
      value={draft[key]}
      onChange={(event) => setDraft({ ...draft, [key]: event.currentTarget.value })}
    />
  ));
}
