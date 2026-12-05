import { useRef, useState, type FormEvent } from 'react';
import { SUPPORT_GUEST_CREATE } from '@intafaced/contracts/support-guest-create-procedures';
import { useDataEnv } from '../../data/hooks';
import type { ApiResult } from '../../shared/api';
import { ServiceOffNotice } from '../../shared/service-off';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate, SelectField, TextAreaField, TextField } from '@intafaced/ui/lit/templates';
import { categoryLabel, topicFromAddress } from './support-category';
import { CATEGORY_VALUES } from './support-schemas';
import { deskCopy } from './support-desk-copy';
import { guestCopy } from './support-guest-copy';
import { guestRefusalWords } from './support-guest';
import { localeDateTime } from '@intafaced/i18n/display';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

type GuestT = ReturnType<typeof guestCopy.useCopy>['t'];

/** The plain sentence for a refusal of the guest path; its code is shown as a labelled reference. */
function GuestRefusal({ refusal, t }: { refusal: Refusal; t: GuestT }) {
  const words = guestRefusalWords(refusal);
  if (words.kind === 'not-connected')
    return (
      <div role="alert" data-testid="support-guest-not-connected">
        <ServiceOffNotice code="vendor.email" action={t('verifyAction')} />
        <p className="lt-muted">{t('pendingBody')}</p>
      </div>
    );
  const sentence = words.key === 'unset' ? t('unset', { setting: words.setting }) : t(words.key);
  return (
    <p role="alert" className="lt-refusal" data-testid="support-guest-refusal" data-code={words.code ?? undefined}>
      {sentence} {words.code ? <RefusalReference code={words.code} /> : null}
    </p>
  );
}

/**
 * /support/new for someone who is not signed in (SP-tickets-01): the same request form with an email field. Sending it
 * opens nothing: it shows "check your email", and the request is opened when the emailed link is used.
 */
export function GuestNewRequest() {
  const copy = deskCopy.useCopy();
  const { t } = guestCopy.useCopy();
  const { api } = useDataEnv();
  const [email, setEmail] = useState(''),
    // `?topic=phishing` (Security's "Report a scam message") opens a scam report; any other topic is the default.
    [category, setCategory] = useState<string>(() => topicFromAddress() ?? 'other'),
    [subject, setSubject] = useState(''),
    [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; expires: string } | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // One key per submission: sending the same words again (a retry, a double tap, a resend once a sender exists) answers
  // the first one. Changed words are a new submission with a new key.
  const key = useRef<{ id: string; words: string } | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const words = JSON.stringify([email.trim().toLowerCase(), category, subject.trim(), body.trim()]);
    if (key.current?.words !== words) key.current = { id: `guest:${crypto.randomUUID()}`, words };
    const answer = await api.call(SUPPORT_GUEST_CREATE, {
      email: email.trim(),
      category,
      subject: subject.trim(),
      body: body.trim(),
      clientRequestId: key.current.id,
    });
    setBusy(false);
    if (answer.ok) setSent({ email: email.trim(), expires: localeDateTime(new Date(answer.data.linkExpiresAt)) });
    else setRefusal(answer);
  }

  if (sent)
    return (
      <section data-testid="support-guest-check-email" aria-live="polite">
        <FlowTemplate
          title={t('checkTitle')}
          state={{ kind: 'ready' }}
          step={<p role="status">{t('checkBody', { email: sent.email, expires: sent.expires })}</p>}
          actions={
            <Button
              tone="secondary"
              onClick={() => {
                key.current = null;
                setSent(null);
                setSubject('');
                setBody('');
              }}
            >
              {t('checkAgain')}
            </Button>
          }
        />
      </section>
    );
  return (
    <section data-testid="support-guest-new" aria-label={copy.t('tabNew')}>
      <FlowTemplate
        title={copy.t('pageNewRequest')}
        state={{ kind: 'ready' }}
        step={
          <form className="lt-stack" onSubmit={(event) => void send(event)}>
            <p className="lt-hint">{t('intro')}</p>
            <p role="note">{copy.t('newWarning')}</p>
            <TextField
              label={t('emailField')}
              type="email"
              autoComplete="email"
              lang="zxx"
              value={email}
              onChange={setEmail}
              required
              maxLength={320}
            />
            <SelectField
              label={copy.t('topicField')}
              value={category}
              onChange={setCategory}
              options={CATEGORY_VALUES.map((value) => ({ value, label: categoryLabel(value) }))}
            />
            <TextField label={copy.t('subjectField')} lang="und" value={subject} onChange={setSubject} required maxLength={200} />
            <TextAreaField
              label={copy.t('messageField')}
              lang="und"
              value={body}
              onChange={setBody}
              maxLength={10000}
              rows={7}
              hint={copy.t('characters', { count: body.length, max: 10000 })}
            />
            {refusal ? <GuestRefusal refusal={refusal} t={t} /> : null}
            <div className="lt-actions">
              <Button type="submit" tone="primary" disabled={busy || !email.trim() || !subject.trim() || !body.trim()}>
                {busy ? t('sending') : t('send')}
              </Button>
            </div>
          </form>
        }
        help={
          <p>
            <a className="lt-link" href="/login">
              {t('signInInstead')}
            </a>
          </p>
        }
      />
    </section>
  );
}
