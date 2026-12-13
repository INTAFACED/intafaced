import {
  SUPPORT_FIELD_TEXT_MAX,
  supportFieldAllowedOptions,
  supportFormFieldShown,
  supportFormValuesProblem,
  supportOwn,
  type SupportField,
  type SupportFieldValue,
  type SupportForm,
  type SupportRequestForms,
} from '@intafaced/contracts/support-forms';
import { CheckField, SelectField, TextField } from '@intafaced/ui/lit/templates';
import { deskCopy } from './support-desk-copy';

export type FormAnswers = Record<string, SupportFieldValue>;

export function formAnswers(form: SupportForm, fields: readonly SupportField[], raw: FormAnswers): FormAnswers {
  const byId = new Map(fields.map((field) => [field.id, field]));
  const out: FormAnswers = {};
  for (const entry of form.fields) {
    const field = byId.get(entry.fieldId);
    if (!field || !supportFormFieldShown(entry, out)) continue;
    if (field.kind === 'checkbox') {
      out[entry.fieldId] = supportOwn(raw, entry.fieldId) === true;
      continue;
    }
    const value = supportOwn(raw, entry.fieldId);
    if (value === undefined || value === '' || typeof value === 'boolean') continue;
    if (field.kind === 'choice' && !supportFieldAllowedOptions(field, out).some((option) => option.value === value)) continue;
    out[entry.fieldId] = value.trim();
  }
  return out;
}

export function formReady(form: SupportForm, fields: readonly SupportField[], raw: FormAnswers): boolean {
  return supportFormValuesProblem(form, fields, formAnswers(form, fields, raw)) === null;
}

export function RequestTypeFields({
  catalogue,
  unread,
  formId,
  onFormId,
  answers,
  onAnswers,
}: {
  catalogue: SupportRequestForms | null;
  unread: boolean;
  formId: string;
  onFormId: (id: string) => void;
  answers: FormAnswers;
  onAnswers: (next: FormAnswers) => void;
}) {
  const copy = deskCopy.useCopy();
  const forms = catalogue?.forms ?? [];
  const form = forms.find((row) => row.id === formId) ?? null;
  const shown = form && catalogue ? formAnswers(form, catalogue.fields, answers) : {};
  const fieldsById = new Map((catalogue?.fields ?? []).map((field) => [field.id, field]));
  const set = (fieldId: string, value: SupportFieldValue) => {
    const next = { ...answers, [fieldId]: value };
    if (!form || !catalogue) return onAnswers(next);
    const kept = formAnswers(form, catalogue.fields, next);
    onAnswers(Object.fromEntries(Object.entries(next).filter(([id]) => id === fieldId || id in kept)));
  };
  return (
    <>
      <SelectField
        label={copy.t('requestTypeField')}
        value={formId}
        onChange={onFormId}
        options={[{ value: '', label: copy.t('requestTypeGeneral') }, ...forms.map((row) => ({ value: row.id, label: row.name }))]}
        hint={catalogue && forms.length === 0 ? copy.t('requestTypeNone') : unread ? copy.t('requestTypeUnread') : undefined}
      />
      {form &&
        catalogue &&
        form.fields.map((entry) => {
          const field = fieldsById.get(entry.fieldId);
          if (!field || !supportFormFieldShown(entry, shown)) return null;
          const value = answers[field.id];
          const label = (
            <>
              <span lang="und">{field.label}</span>
              {entry.required ? ` (${copy.t('requiredMark')})` : ''}
            </>
          );
          if (field.kind === 'choice') {
            const options = supportFieldAllowedOptions(field, shown);
            return (
              <SelectField
                key={field.id}
                label={label}
                aria-required={entry.required}
                required={entry.required}
                value={typeof value === 'string' && options.some((o) => o.value === value) ? value : ''}
                onChange={(next) => set(field.id, next)}
                options={[
                  { value: '', label: copy.t('fieldPick') },
                  ...options.map((option) => ({ value: option.value, label: option.label })),
                ]}
              />
            );
          }
          if (field.kind === 'checkbox')
            return (
              <CheckField
                key={field.id}
                label={label}
                required={entry.required}
                checked={value === true}
                onChange={(checked) => set(field.id, checked)}
              />
            );
          return (
            <TextField
              key={field.id}
              label={label}
              type={field.kind === 'date' ? 'date' : 'text'}
              inputMode={field.kind === 'decimal' ? 'decimal' : undefined}
              hint={field.kind === 'decimal' ? copy.t('fieldDecimalHint') : undefined}
              required={entry.required}
              maxLength={SUPPORT_FIELD_TEXT_MAX}
              value={typeof value === 'string' ? value : ''}
              onChange={(next) => set(field.id, next)}
            />
          );
        })}
    </>
  );
}
