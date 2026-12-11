import { useState } from 'react';
import { Button, Checkbox, Field, Segmented } from '@intafaced/ui/lit';
import { Section, Waiting } from '../../more';
import { useWhen } from './DailyLossParts';
import {
  useCoolDown,
  useSaveCoolDown,
  type CoolDownChange,
  type CoolDownMode,
  type CoolDownTerms,
  type CoolDownView,
} from './daily-loss-source';
import { cooldownCopy } from './cooldown-copy';

type T = ReturnType<typeof cooldownCopy.useCopy>['t'];
const MINUTES_RE = /^[0-9]{1,4}$/;

/** The minutes, said in the plural form their count needs. */
const span = (t: T, minutes: number) => t('span', { count: String(minutes) });

function termsText(t: T, terms: CoolDownTerms) {
  return t(terms.mode === 'advisory' ? 'termsAdvisory' : 'termsBlocking', { span: span(t, terms.minutes) });
}

/** "Cool down after a loss" on Risk rules (J-derivatives-35 #7): off until set; the losing close and its end while it runs. */
export function LossCooldownRule({ owner }: { owner: string }) {
  const { t } = cooldownCopy.useCopy();
  const view = useCoolDown(owner);
  if (view.status === 'loading' || view.status === 'empty')
    return (
      <Section title={t('heading')}>
        <Waiting label={t('heading')} />
      </Section>
    );
  if (view.status !== 'ready')
    return (
      <Section title={t('heading')}>
        <p role="alert" data-testid="loss-cooldown-unread">
          {t('ruleUnread')}
        </p>
      </Section>
    );
  return <Rule owner={owner} view={view.data} />;
}

function Rule({ owner, view }: { owner: string; view: CoolDownView }) {
  const { t } = cooldownCopy.useCopy();
  const when = useWhen();
  const save = useSaveCoolDown(owner);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<{ text: string; failed: boolean } | null>(null);
  const active = view.active;

  async function apply(change: CoolDownChange) {
    setSaved(null);
    const answer = await save(change);
    if (!answer.ok) return setSaved({ text: t('saveFailed', { detail: answer.message }), failed: true });
    const pending = answer.data.pending;
    setEditing(false);
    setSaved(
      pending ? { text: t('savedWaits', { time: when(pending.effectiveAt) }), failed: false } : { text: t('savedNow'), failed: false },
    );
  }

  return (
    <Section title={t('heading')}>
      <div className="lt-stack" data-testid="loss-cooldown">
        <p className="lt-hint">{t('intro')}</p>
        <p className="lt-strong" data-testid="loss-cooldown-state" data-mode={active?.mode ?? 'off'} data-minutes={active?.minutes ?? ''}>
          {active === null ? t('off') : t(active.mode === 'advisory' ? 'onAdvisory' : 'onBlocking', { span: span(t, active.minutes) })}
        </p>
        {active && view.cooling ? (
          <p role="status" data-testid="loss-cooldown-cooling" data-ends-at={view.cooling.endsAt} data-loss-at={view.cooling.lossAt}>
            {t('cooling', { at: when(view.cooling.lossAt), ends: when(view.cooling.endsAt) })}
          </p>
        ) : null}
        {view.pending ? (
          <div className="lt-callout lt-stack-tight" data-testid="loss-cooldown-pending" data-effective-at={view.pending.effectiveAt}>
            <h3 className="lt-strong">{t('pendingHeading')}</h3>
            <p>
              {view.pending.terms
                ? t('pendingTerms', { terms: termsText(t, view.pending.terms), time: when(view.pending.effectiveAt) })
                : t('pendingOff', { time: when(view.pending.effectiveAt) })}
            </p>
            {active ? <p>{t('pendingUntil', { terms: termsText(t, active) })}</p> : null}
          </div>
        ) : null}
        {editing || active !== null ? (
          <RuleForm
            key={`${active?.mode ?? 'off'}:${active?.minutes ?? ''}`}
            initial={active}
            onSave={(mode, minutes) => apply({ kind: 'set', mode, minutes })}
            onOff={active === null ? null : () => apply({ kind: 'off' })}
            onCancel={active === null ? () => setEditing(false) : null}
          />
        ) : (
          <div className="lt-row">
            <Button tone="primary" onClick={() => setEditing(true)}>
              {t('turnOn')}
            </Button>
          </div>
        )}
        {saved ? (
          <p role={saved.failed ? 'alert' : 'status'} data-testid="loss-cooldown-saved">
            {saved.text}
          </p>
        ) : null}
      </div>
    </Section>
  );
}

function RuleForm({
  initial,
  onSave,
  onOff,
  onCancel,
}: {
  initial: CoolDownTerms | null;
  onSave: (mode: CoolDownMode, minutes: number) => Promise<void>;
  onOff: (() => Promise<void>) | null;
  onCancel: (() => void) | null;
}) {
  const { t } = cooldownCopy.useCopy();
  const [mode, setMode] = useState<CoolDownMode>(initial?.mode ?? 'advisory');
  const [minutes, setMinutes] = useState(initial ? String(initial.minutes) : '');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    await task();
    setBusy(false);
  }
  function submit() {
    const v = minutes.trim();
    const n = MINUTES_RE.test(v) ? Number(v) : 0;
    if (n < 1 || n > 1440) return setInvalid(true);
    setInvalid(false);
    void run(() => onSave(mode, n));
  }
  return (
    <form
      className="lt-stack"
      aria-label={t('heading')}
      data-testid="loss-cooldown-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Segmented
        label={t('modeLabel')}
        options={[
          { value: 'advisory', label: t('warnMe') },
          { value: 'blocking', label: t('stopNew') },
        ]}
        value={mode}
        onChange={setMode}
      />
      <Field
        label={t('minutesLabel')}
        hint={t('minutesHint')}
        inputMode="numeric"
        value={minutes}
        onChange={(event) => setMinutes(event.currentTarget.value)}
        {...(invalid ? { error: t('minutesInvalid') } : {})}
      />
      <div className="lt-row">
        <Button tone="primary" type="submit" disabled={busy}>
          {busy ? t('saving') : t('save')}
        </Button>
        {onOff ? (
          <Button tone="quiet" disabled={busy} onClick={() => void run(onOff)}>
            {t('turnOff')}
          </Button>
        ) : null}
        {onCancel ? (
          <Button tone="quiet" disabled={busy} onClick={onCancel}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** The review's confirm while a "Warn me" cool-down runs: the opening order goes only once ticked. */
export function CooldownConfirm({
  view,
  accepted,
  onAccept,
}: {
  view: CoolDownView;
  accepted: boolean;
  onAccept: (checked: boolean) => void;
}) {
  const { t } = cooldownCopy.useCopy();
  const when = useWhen();
  if (!view.active || !view.cooling) return null;
  return (
    <section
      aria-label={t('confirmHeading')}
      data-testid="loss-cooldown-confirm"
      data-ends-at={view.cooling.endsAt}
      data-loss-at={view.cooling.lossAt}
      className="lt-callout lt-stack-tight"
    >
      <h3 className="lt-strong">{t('confirmHeading')}</h3>
      <p>{t('confirmBody', { at: when(view.cooling.lossAt), span: span(t, view.active.minutes), ends: when(view.cooling.endsAt) })}</p>
      <Checkbox checked={accepted} onCheckedChange={onAccept}>
        {t('confirmAccept')}
      </Checkbox>
    </section>
  );
}

/** What the review shows when svc-trade refused an opening order under a "Stop new trades" cool-down. */
export function CooldownRefused({ view, code }: { view: CoolDownView | null; code: string }) {
  const { t } = cooldownCopy.useCopy();
  const when = useWhen();
  if (!view?.active) return null;
  const minutes = span(t, view.active.minutes);
  return (
    <section
      role="alert"
      aria-label={t('refusedHeading')}
      data-testid="loss-cooldown-refused"
      data-code={code}
      data-ends-at={view.cooling?.endsAt ?? ''}
      data-loss-at={view.cooling?.lossAt ?? ''}
      className="lt-callout lt-stack-tight"
    >
      <h3 className="lt-strong">{t('refusedHeading')}</h3>
      <p>
        {code === 'trade.cool_down_active' && view.cooling
          ? t('refusedBody', { at: when(view.cooling.lossAt), span: minutes, ends: when(view.cooling.endsAt) })
          : t('refusedUnread', { span: minutes })}
      </p>
    </section>
  );
}
