import { useState } from 'react';
import { Button, Checkbox, Field, Segmented } from '@intafaced/ui/lit';
import { Section, Waiting } from '../../more';
import { useWhen } from './DailyLossParts';
import {
  useSaveTradeLimit,
  useTradeLimit,
  type TradeLimitChange,
  type TradeLimitMode,
  type TradeLimitTerms,
  type TradeLimitView,
} from './daily-loss-source';
import { tradeLimitCopy } from './trade-limit-copy';

type T = ReturnType<typeof tradeLimitCopy.useCopy>['t'];
const CAP_RE = /^[0-9]{1,4}$/;

const orders = (t: T, count: number) => t('orders', { count: String(count) });

function capsText(t: T, terms: TradeLimitTerms) {
  const hour = terms.perHour === null ? null : t('capHour', { orders: orders(t, terms.perHour) });
  const day = terms.perDay === null ? null : t('capDay', { orders: orders(t, terms.perDay) });
  return hour && day ? t('capsBoth', { hour, day }) : (hour ?? day ?? '');
}

const termsText = (t: T, terms: TradeLimitTerms) =>
  t(terms.mode === 'advisory' ? 'termsAdvisory' : 'termsBlocking', { caps: capsText(t, terms) });

/** "Trade limit" on Risk rules (J-derivatives-35 #8): off until set; the hour's and the day's opening orders while on. */
export function TradeLimitRule({ owner }: { owner: string }) {
  const { t } = tradeLimitCopy.useCopy();
  const view = useTradeLimit(owner);
  if (view.status === 'loading' || view.status === 'empty')
    return (
      <Section title={t('heading')}>
        <Waiting label={t('heading')} />
      </Section>
    );
  if (view.status !== 'ready')
    return (
      <Section title={t('heading')}>
        <p role="alert" data-testid="trade-limit-unread">
          {t('ruleUnread')}
        </p>
      </Section>
    );
  return <Rule owner={owner} view={view.data} />;
}

function Rule({ owner, view }: { owner: string; view: TradeLimitView }) {
  const { t } = tradeLimitCopy.useCopy();
  const when = useWhen();
  const save = useSaveTradeLimit(owner);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<{ text: string; failed: boolean } | null>(null);
  const active = view.active;

  async function apply(change: TradeLimitChange) {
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
      <div className="lt-stack" data-testid="trade-limit">
        <p className="lt-hint">{t('intro')}</p>
        <p
          className="lt-strong"
          data-testid="trade-limit-state"
          data-mode={active?.mode ?? 'off'}
          data-per-hour={active?.perHour ?? ''}
          data-per-day={active?.perDay ?? ''}
        >
          {active === null ? t('off') : t(active.mode === 'advisory' ? 'onAdvisory' : 'onBlocking', { caps: capsText(t, active) })}
        </p>
        {active ? (
          view.counted ? (
            <p
              role="status"
              data-testid="trade-limit-count"
              data-hour={view.counted.hour.count}
              data-day={view.counted.day.count}
              data-resets-at={view.counted.day.resetsAt}
            >
              {t('counted', {
                hour: orders(t, view.counted.hour.count),
                day: orders(t, view.counted.day.count),
                resets: when(view.counted.day.resetsAt),
              })}
            </p>
          ) : (
            <p role="alert" data-testid="trade-limit-count-unread">
              {t('countUnread')}
            </p>
          )
        ) : null}
        {view.pending ? (
          <div className="lt-callout lt-stack-tight" data-testid="trade-limit-pending" data-effective-at={view.pending.effectiveAt}>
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
            key={`${active?.mode ?? 'off'}:${active?.perHour ?? ''}:${active?.perDay ?? ''}`}
            initial={active}
            onSave={(mode, perHour, perDay) => apply({ kind: 'set', mode, perHour, perDay })}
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
          <p role={saved.failed ? 'alert' : 'status'} data-testid="trade-limit-saved">
            {saved.text}
          </p>
        ) : null}
      </div>
    </Section>
  );
}

/** A cap as typed: null when left empty, NaN when not a whole number from 1 to 1000. */
function capOf(raw: string): number | null {
  const v = raw.trim();
  if (v === '') return null;
  const n = CAP_RE.test(v) ? Number(v) : Number.NaN;
  return n >= 1 && n <= 1000 ? n : Number.NaN;
}

function RuleForm({
  initial,
  onSave,
  onOff,
  onCancel,
}: {
  initial: TradeLimitTerms | null;
  onSave: (mode: TradeLimitMode, perHour: number | null, perDay: number | null) => Promise<void>;
  onOff: (() => Promise<void>) | null;
  onCancel: (() => void) | null;
}) {
  const { t } = tradeLimitCopy.useCopy();
  const [mode, setMode] = useState<TradeLimitMode>(initial?.mode ?? 'advisory');
  const [perHour, setPerHour] = useState(initial?.perHour ? String(initial.perHour) : '');
  const [perDay, setPerDay] = useState(initial?.perDay ? String(initial.perDay) : '');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    await task();
    setBusy(false);
  }
  function submit() {
    const hour = capOf(perHour);
    const day = capOf(perDay);
    if (Number.isNaN(hour) || Number.isNaN(day) || (hour === null && day === null)) return setInvalid(true);
    setInvalid(false);
    void run(() => onSave(mode, hour, day));
  }
  return (
    <form
      className="lt-stack"
      aria-label={t('heading')}
      data-testid="trade-limit-form"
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
      <Field label={t('perHourLabel')} inputMode="numeric" value={perHour} onChange={(event) => setPerHour(event.currentTarget.value)} />
      <Field
        label={t('perDayLabel')}
        hint={t('capsHint')}
        inputMode="numeric"
        value={perDay}
        onChange={(event) => setPerDay(event.currentTarget.value)}
        {...(invalid ? { error: t('capsInvalid') } : {})}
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

/** The count, the cap and when it clears, for the cap one more opening order passes. */
function passed(view: TradeLimitView) {
  const c = view.counted;
  if (!view.active || !c?.reached || !c.clearsAt) return null;
  const hour = c.reached === 'hour';
  return {
    hour,
    count: hour ? c.hour.count : c.day.count,
    limit: (hour ? view.active.perHour : view.active.perDay) ?? 0,
    clearsAt: c.clearsAt,
  };
}

/** The review's confirm while a "Warn me" trade limit is reached: the opening order goes only once ticked. */
export function TradeLimitConfirm({
  view,
  accepted,
  onAccept,
}: {
  view: TradeLimitView;
  accepted: boolean;
  onAccept: (checked: boolean) => void;
}) {
  const { t } = tradeLimitCopy.useCopy();
  const when = useWhen();
  const p = passed(view);
  if (!p) return null;
  return (
    <section
      aria-label={t('confirmHeading')}
      data-testid="trade-limit-confirm"
      data-reached={p.hour ? 'hour' : 'day'}
      data-count={p.count}
      data-limit={p.limit}
      data-clears-at={p.clearsAt}
      className="lt-callout lt-stack-tight"
    >
      <h3 className="lt-strong">{t('confirmHeading')}</h3>
      <p>{t(p.hour ? 'confirmHour' : 'confirmDay', { count: orders(t, p.count), limit: String(p.limit), clears: when(p.clearsAt) })}</p>
      <Checkbox checked={accepted} onCheckedChange={onAccept}>
        {t('confirmAccept')}
      </Checkbox>
    </section>
  );
}

/** What the review shows when svc-trade refused an opening order under a "Stop new trades" trade limit. */
export function TradeLimitRefused({ view, code }: { view: TradeLimitView | null; code: string }) {
  const { t } = tradeLimitCopy.useCopy();
  const when = useWhen();
  if (!view?.active) return null;
  const p = code === 'trade.trade_limit_reached' ? passed(view) : null;
  return (
    <section
      role="alert"
      aria-label={t('refusedHeading')}
      data-testid="trade-limit-refused"
      data-code={code}
      data-count={p?.count ?? ''}
      data-limit={p?.limit ?? ''}
      data-clears-at={p?.clearsAt ?? ''}
      className="lt-callout lt-stack-tight"
    >
      <h3 className="lt-strong">{t('refusedHeading')}</h3>
      <p>
        {p
          ? t(p.hour ? 'refusedHour' : 'refusedDay', { count: orders(t, p.count), limit: String(p.limit), clears: when(p.clearsAt) })
          : t(code === 'trade.trade_limit_reached' ? 'refusedPast' : 'refusedUnread')}
      </p>
    </section>
  );
}
