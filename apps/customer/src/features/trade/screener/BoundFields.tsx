import { useState, type FormEvent } from 'react';
import { Field } from '@intafaced/ui/lit';
import { BOUNDS, draftOf, filtersOf, isBadBound, type Draft, type ScreenFilters } from './model';
import { screenerCopy } from './screener-copy';

/** The filter form's draft: what is typed, the bound that isn't a number, and applying it. */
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
      const wrong = BOUNDS.find((key) => isBadBound(draft[key]));
      setBad(wrong ? t('badBound', { label: t(wrong), value: draft[wrong] }) : null);
      if (!wrong) apply(filtersOf(draft));
    },
  };
}

/** One field per bound of the screen. */
export function BoundFields({ draft, setDraft }: { draft: Draft; setDraft: (next: Draft) => void }) {
  const { t } = screenerCopy.useCopy();
  return BOUNDS.map((key) => (
    <Field
      key={key}
      label={t(key)}
      aria-label={t(key)}
      value={draft[key]}
      onChange={(event) => setDraft({ ...draft, [key]: event.currentTarget.value })}
    />
  ));
}
