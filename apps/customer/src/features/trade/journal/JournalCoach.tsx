import { useId, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { RefusalBox, TextAreaField, type Refusal } from '@intafaced/ui/lit/templates';
import { TRADE_JOURNAL_COACH, type JournalCoachChecklist } from '@intafaced/contracts/trade-journal-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { useApi } from '../../session';
import { displayAmount } from '../../../shared/money';
import { TestMark } from '../venue/volt/VoltVenue';
import { journalCoachCopy } from './journal-coach-copy';

type Result = ProcedureOutput<typeof TRADE_JOURNAL_COACH>;
type Answered = Extract<Result, { status: 'answered' }>;
type T = ReturnType<typeof journalCoachCopy.useCopy>['t'];

type RefusalKey = 'engineUnavailable' | 'priceUnset' | 'spendLimit' | 'fundsInsufficient' | 'replay' | 'runInProgress' | 'scopeUnset';
const REFUSALS: Readonly<Record<string, RefusalKey>> = {
  'agents.coach_engine_unavailable': 'engineUnavailable',
  'agents.price_unset': 'priceUnset',
  'agents.spend_limit': 'spendLimit',
  'agents.funds_insufficient': 'fundsInsufficient',
  'agents.request_id_replay': 'replay',
  'agents.run_in_progress': 'runInProgress',
  'agents.execute_scope_unset': 'scopeUnset',
};

const href = (tradeId: string) => `/trade/journal?trade=${encodeURIComponent(tradeId)}`;
const when = (iso: string) => new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

/** One request per question over one read of the journal: asking again after a lost reply reads the stored answer. */
async function requestIdFor(owner: string, since: string, question: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${owner}\n${since}\n${question.trim()}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `journal-coach:${Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

type Asked =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; result: Result }
  | { kind: 'uncertain' }
  | { kind: 'failed'; detail: string; code?: string };

export function JournalCoach({ owner, since }: { owner: string; since: string }) {
  const { t } = journalCoachCopy.useCopy();
  const api = useApi();
  const fieldId = useId();
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState<Asked>({ kind: 'idle' });

  async function send(text: string) {
    setAsked({ kind: 'loading' });
    try {
      const requestId = await requestIdFor(owner, since, text);
      const res = await api.call(TRADE_JOURNAL_COACH, { owner, since, question: text, requestId });
      if (res.ok) setAsked({ kind: 'done', result: res.data });
      else if (res.reason === 'uncertain' || res.reason === 'aborted') setAsked({ kind: 'uncertain' });
      else setAsked({ kind: 'failed', detail: res.message, ...(res.code ? { code: res.code } : {}) });
    } catch {
      setAsked({ kind: 'uncertain' });
    }
  }

  return (
    <section className="lt-stack" aria-labelledby={`${fieldId}-title`} data-testid="journal-coach">
      <h2 id={`${fieldId}-title`}>{t('title')}</h2>
      <p className="lt-hint">{t('intro')}</p>
      <form
        className="lt-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const text = question.trim();
          if (text && asked.kind !== 'loading') void send(text);
        }}
      >
        <TextAreaField id={fieldId} label={t('question')} rows={3} maxLength={2000} value={question} onChange={setQuestion} />
        <Button type="submit" tone="primary" disabled={!question.trim() || asked.kind === 'loading'}>
          {t('ask')}
        </Button>
      </form>
      {asked.kind === 'loading' ? <p role="status">{t('asking')}</p> : null}
      {asked.kind === 'uncertain' ? <RefusalBox refusal={{ variant: 'unreachable', title: t('uncertain'), body: t('uncertain') }} /> : null}
      {asked.kind === 'failed' ? (
        <div data-testid="journal-coach-refused" data-refusal-code={asked.code}>
          <RefusalBox
            refusal={{
              variant: 'unreachable',
              title: t('unavailable', { detail: asked.detail }),
              body: t('refused'),
              ...(asked.code ? { reference: asked.code } : {}),
            }}
          />
        </div>
      ) : null}
      {asked.kind === 'done' && asked.result.status === 'refused' ? <Refused result={asked.result} t={t} /> : null}
      {asked.kind === 'done' && asked.result.status === 'answered' ? <Answer result={asked.result} t={t} /> : null}
    </section>
  );
}

function Refused({ result, t }: { result: Extract<Result, { status: 'refused' }>; t: T }) {
  if (result.code === 'agents.advice_forbidden') {
    const refusal: Refusal = { variant: 'refused', title: t('advice'), body: t('adviceBody'), reference: result.code };
    return (
      <div className="lt-stack" data-testid="journal-coach-refused" data-refusal-code={result.code}>
        <RefusalBox refusal={refusal} />
        {result.checklist ? <Checklist list={result.checklist} t={t} /> : null}
      </div>
    );
  }
  const key = REFUSALS[result.code];
  return (
    <div data-testid="journal-coach-refused" data-refusal-code={result.code}>
      <RefusalBox refusal={{ variant: 'refused', title: key ? t(key) : t('refused'), body: t('refused'), reference: result.code }} />
    </div>
  );
}

function Checklist({ list, t }: { list: JournalCoachChecklist; t: T }) {
  const mode = (m: 'advisory' | 'blocking') => t(m === 'advisory' ? 'modeAdvisory' : 'modeBlocking');
  const inAsset = (v: string | null, asset: string | null) => (v === null ? t('none_') : `${displayAmount(v)}${asset ? ` ${asset}` : ''}`);
  const rows: [string, string, string][] = [];
  const last = list.lastTrade;
  if (last) {
    rows.push(['stop', t('cStop', { market: last.symbol }), last.plannedStop === null ? t('none_') : displayAmount(last.plannedStop)]);
    rows.push(['size', t('cSize'), displayAmount(last.size)]);
    rows.push(['one-r', t('cOneR'), inAsset(last.oneR, list.feeAsset)]);
  }
  if (list.dailyLoss) {
    rows.push(['limit', t('cLimit', { mode: mode(list.dailyLoss.mode) }), inAsset(list.dailyLoss.limit, list.dailyLoss.asset)]);
    rows.push(['loss', t('cLoss'), inAsset(list.dailyLoss.loss, list.dailyLoss.asset)]);
  }
  if (list.coolDown) rows.push(['cool-down', t('cCoolDown'), `${list.coolDown.minutes} min, ${mode(list.coolDown.mode)}`]);
  return (
    <section className="lt-stack" aria-label={t('checklistTitle')} data-testid="journal-coach-checklist">
      <h3>{t('checklistTitle')}</h3>
      {last ? null : <p className="lt-hint">{t('cNoTrade')}</p>}
      {list.dailyLoss ? null : <p className="lt-hint">{t('cNoLimit')}</p>}
      {list.dailyLoss?.reached ? <p data-testid="journal-coach-reached">{t('cReached')}</p> : null}
      <dl className="lt-stack">
        {rows.map(([key, label, value]) => (
          <div key={key} data-figure={key}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Answer({ result, t }: { result: Answered; t: T }) {
  const p = result.pattern;
  const minutesAfter = (opened: string, loss: string) => String(Math.round((Date.parse(opened) - Date.parse(loss)) / 60_000));
  const together =
    p.totalR === null
      ? ''
      : p.rCounted === p.trades.length
        ? t('patternR', { r: displayAmount(p.totalR) })
        : t('patternRPart', { r: displayAmount(p.totalR), count: String(p.rCounted) });
  return (
    <section className="lt-stack" aria-label={t('answerTitle')} data-testid="journal-coach-answer" data-engine={result.engine}>
      <h3>
        <TestMark test={result.engine !== 'live'} /> {t('answerTitle')}
      </h3>
      {result.replayed ? <p className="lt-hint">{t('replayed')}</p> : null}
      <p lang="und" data-testid="journal-coach-text">
        {result.answer}
      </p>
      <h4>{t('patternTitle')}</h4>
      <p data-testid="journal-coach-pattern" data-count={p.trades.length} data-total-r={p.totalR ?? undefined}>
        {p.trades.length === 0
          ? t('patternNone', { minutes: String(p.windowMinutes) })
          : [t('pattern', { count: String(p.trades.length), minutes: String(p.windowMinutes) }), together].filter(Boolean).join(', ')}
      </p>
      <ul className="lt-stack" aria-label={t('patternTitle')}>
        {p.trades.map((x) => (
          <li key={x.tradeId} data-trade={x.tradeId}>
            <a className="lt-link lt-link-alone" href={href(x.tradeId)}>
              {t('tradeLine', {
                market: x.symbol,
                opened: when(x.openedAt),
                minutes: minutesAfter(x.openedAt, x.lossClosedAt),
                r: x.rMultiple === null ? t('noR') : `${displayAmount(x.rMultiple)}R`,
              })}
            </a>
          </li>
        ))}
      </ul>
      <p data-testid="journal-coach-cool-down">
        {p.coolDown
          ? t('coolDownOn', {
              minutes: String(p.coolDown.minutes),
              mode: t(p.coolDown.mode === 'advisory' ? 'modeAdvisory' : 'modeBlocking'),
            })
          : t('coolDownOff')}
      </p>
      {result.charge.state === 'settled' ? (
        <dl data-testid="journal-coach-billed" data-amount={result.charge.billedAmount}>
          <dt>{t('billed')}</dt>
          <dd>
            <TestMark test={result.engine !== 'live'} /> {displayAmount(result.charge.billedAmount)} {result.assetId}
          </dd>
        </dl>
      ) : (
        <p className="lt-hint" data-testid="journal-coach-unpaid" data-refusal-code={result.charge.code}>
          {t('unpaid')}
        </p>
      )}
    </section>
  );
}
