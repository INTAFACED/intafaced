import { useId, useState } from 'react';
import { formatNumberToParts } from '@intafaced/i18n';
import { Button, Figure, type FigurePart } from '@intafaced/ui/lit';
import { RefusalBox, TextAreaField, type Refusal } from '@intafaced/ui/lit/templates';
import { AGENTS_COACH_JOURNAL } from '@intafaced/contracts/agents-coach-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { compare, formatAmount, parseAmount, sub } from '@intafaced/money-math';
import { useApi } from '../../session';
import { usePreferences } from '../../../shared/preferences';
import { displayAmount } from '../../../shared/money';
import { TestMark } from '../venue/volt/VoltVenue';
import { counted, useDailyLoss } from '../risk/daily-loss-source';
import { journalCoachCopy } from './journal-coach-copy';
import { ownFigures, tradePrice } from './journal-model';

type Result = ProcedureOutput<typeof AGENTS_COACH_JOURNAL> | { status: 'refused'; code: string };
type Answered = Extract<Result, { status: 'answered' }>;
type CopyKey =
  | 'advice'
  | 'journalUnavailable'
  | 'journalNotOwn'
  | 'engineUnavailable'
  | 'priceUnset'
  | 'spendLimit'
  | 'fundsInsufficient'
  | 'replay'
  | 'runInProgress'
  | 'scopeUnset'
  | 'personOnly'
  | 'unknownRefusal';

const REFUSALS: Readonly<Record<string, CopyKey>> = {
  'agents.advice_forbidden': 'advice',
  'agents.coach_journal_unavailable': 'journalUnavailable',
  'agents.coach_journal_not_own': 'journalNotOwn',
  'agents.coach_engine_unavailable': 'engineUnavailable',
  'agents.price_unset': 'priceUnset',
  'agents.spend_limit': 'spendLimit',
  'agents.funds_insufficient': 'fundsInsufficient',
  'agents.request_id_replay': 'replay',
  'agents.run_in_progress': 'runInProgress',
  'agents.execute_scope_unset': 'scopeUnset',
  'agents.execute_person_only': 'personOnly',
};

/** The same question on the same account is the same request: a retry looks the answer up, never asks twice. */
async function requestIdFor(owner: string, question: string): Promise<string> {
  const bytes = new TextEncoder().encode(`journal:${owner.toLowerCase()}\n${question.trim()}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `coach:journal:${Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

type Asked =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; result: Result }
  | { kind: 'uncertain'; question: string }
  | { kind: 'error'; code?: string };

/** The Coach asked from Journal (J-portfolio-19 #7): an answer over the person's own trades opened after a losing close. */
export function JournalCoach({ owner, journal }: { owner: string; journal: TradeJournal }) {
  const api = useApi();
  const { t, Copy } = journalCoachCopy.useCopy();
  const fieldId = useId();
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState<Asked>({ kind: 'idle' });

  async function send(text: string) {
    setAsked({ kind: 'loading' });
    let res: Awaited<ReturnType<typeof api.call<typeof AGENTS_COACH_JOURNAL>>>;
    try {
      res = await api.call(AGENTS_COACH_JOURNAL, { question: text, owner, requestId: await requestIdFor(owner, text) });
    } catch {
      setAsked({ kind: 'uncertain', question: text });
      return;
    }
    if (res.ok) setAsked({ kind: 'done', result: res.data });
    else if (res.reason === 'uncertain' || res.reason === 'aborted') setAsked({ kind: 'uncertain', question: text });
    else if (res.reason === 'forbidden') setAsked({ kind: 'done', result: { status: 'refused', code: res.code ?? res.message } });
    else setAsked({ kind: 'error', ...(res.code ? { code: res.code } : {}) });
  }

  const refusalOf = (code: string): Refusal => ({
    variant: 'refused',
    title: t(REFUSALS[code] ?? 'unknownRefusal'),
    body: t('refusedTitle'),
    reference: code,
  });

  return (
    <section className="lt-stack" aria-labelledby={`${fieldId}-title`} data-testid="journal-coach">
      <h2 id={`${fieldId}-title`}>
        <Copy k="title" />
      </h2>
      <p className="lt-hint">
        <Copy k="intro" />
      </p>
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
          <Copy k="ask" />
        </Button>
      </form>
      {asked.kind === 'loading' && (
        <p role="status">
          <Copy k="asking" />
        </p>
      )}
      {asked.kind === 'uncertain' && (
        <div role="alert" className="lt-stack">
          <RefusalBox refusal={{ variant: 'unreachable', title: t('uncertainTitle'), body: t('uncertainBody') }} />
          <Button tone="secondary" onClick={() => void send(asked.question)}>
            <Copy k="checkAgain" />
          </Button>
        </div>
      )}
      {asked.kind === 'error' && (
        <div role="alert">
          <RefusalBox
            refusal={{
              variant: 'unreachable',
              title: t('errorTitle'),
              body: t('uncertainBody'),
              ...(asked.code ? { reference: asked.code } : {}),
            }}
          />
        </div>
      )}
      {asked.kind === 'done' && asked.result.status === 'refused' && (
        <div role="alert" data-refusal-code={asked.result.code}>
          <RefusalBox refusal={refusalOf(asked.result.code)} />
        </div>
      )}
      {asked.kind === 'done' && asked.result.status === 'refused' && asked.result.code === 'agents.advice_forbidden' && (
        <OwnChecklist owner={owner} journal={journal} />
      )}
      {asked.kind === 'done' && asked.result.status === 'answered' && <CoachAnswer result={asked.result} />}
    </section>
  );
}

function CoachAnswer({ result }: { result: Answered }) {
  const { t, Copy } = journalCoachCopy.useCopy();
  const { language } = usePreferences();
  const j = result.journal;
  const asset = j.feeAsset ?? '';
  const usd = (v: string | null) => (v === null ? t('unknownNet') : `${displayAmount(v)} ${asset}`.trim());
  const test = result.engine !== 'live';
  const parts = (value: string, unit: string): readonly FigurePart[] => [
    ...formatNumberToParts(value, language),
    { type: 'literal', value: ' ' },
    { type: 'currency', value: unit },
  ];
  return (
    <section className="lt-stack" aria-label={t('answerTitle')} data-coach="answered" data-engine={result.engine}>
      <h3>
        <Copy k="answerTitle" />
      </h3>
      {result.replayed && (
        <p className="lt-hint">
          <Copy k="answerReplayed" />
        </p>
      )}
      <h4>
        <Copy k="patternTitle" />
      </h4>
      <p data-testid="coach-pattern">
        {j.trades.length === 0
          ? t('patternNone', { read: String(j.read) })
          : t('pattern', {
              count: String(j.trades.length),
              net: usd(j.netPnl),
              r: displayAmount(j.r),
              rCount: String(j.rCount),
              read: String(j.read),
            })}
      </p>
      {j.trades.length > 0 && (
        <ul className="lt-stack" aria-label={t('tradesTitle')} data-testid="coach-trades">
          {j.trades.map((x) => (
            <li key={x.tradeId} data-trade={x.tradeId}>
              <a className="lt-link" href={`/trade/journal?trade=${encodeURIComponent(x.tradeId)}`}>
                {t('tradeLine', { market: x.symbol, minutes: String(x.minutesAfter), loss: usd(x.loss.netPnl), net: usd(x.netPnl) }) +
                  (x.rMultiple === null ? '' : t('tradeR', { r: displayAmount(x.rMultiple) }))}
              </a>
            </li>
          ))}
        </ul>
      )}
      <p data-testid="coach-suggest">
        <Copy k="suggest" />
      </p>
      <h4>
        <Copy k="words" />
      </h4>
      <p data-testid="coach-words">
        <TestMark test={test} />{' '}
        <span lang="und" data-coach-answer="">
          {result.answer}
        </span>
      </p>
      {result.charge.state === 'settled' ? (
        <p data-testid="coach-billed">
          <Copy k="billed" />: <Figure size="body" parts={parts(result.charge.billedAmount, result.assetId)} test={test} />
        </p>
      ) : (
        <RefusalBox refusal={{ variant: 'account-hold', title: t('billed'), body: t('unpaid'), reference: result.charge.code }} />
      )}
    </section>
  );
}

/** In place of a trade call (J-portfolio-19 #8): the person's own stop, size and daily loss figures, as a checklist. */
function OwnChecklist({ owner, journal }: { owner: string; journal: TradeJournal }) {
  const { t, Copy } = journalCoachCopy.useCopy();
  const figures = ownFigures(journal);
  const daily = useDailyLoss(owner);
  const asset = journal.trades[0]?.feeAsset ?? '';
  const usd = (v: string) => `${displayAmount(v)} ${asset}`.trim();
  const { stop, size } = figures;
  let loss: string;
  let lossState: string;
  if (daily.status === 'ready') {
    const view = daily.data;
    const active = view.active;
    const read = counted(view);
    if (!active) {
      loss = t('lossOff');
      lossState = 'off';
    } else {
      const mode = t(active.mode === 'advisory' ? 'modeAdvisory' : 'modeBlocking');
      const unit = view.asset ?? asset;
      if (!read || read.today.loss === null) {
        loss = t('lossTodayUnread', { limit: displayAmount(active.limit), asset: unit, mode });
        lossState = 'unread';
      } else {
        const today = read.today.loss;
        const head = t('lossOn', { limit: displayAmount(active.limit), asset: unit, mode, loss: displayAmount(today) });
        const reached = read.today.reached || compare(parseAmount(today), parseAmount(active.limit)) >= 0;
        loss = `${head} ${reached ? t('lossReached') : t('lossLeft', { left: displayAmount(formatAmount(sub(parseAmount(active.limit), parseAmount(today)))), asset: unit })}`;
        lossState = reached ? 'reached' : 'under';
      }
    }
  } else if (daily.status === 'loading' || daily.status === 'empty') {
    loss = t('lossChecking');
    lossState = 'checking';
  } else {
    loss = t('lossUnread');
    lossState = 'unread';
  }
  return (
    <section className="lt-stack" aria-label={t('checklistTitle')} data-testid="coach-checklist">
      <h3>
        <Copy k="checklistTitle" />
      </h3>
      <p className="lt-hint">
        <Copy k="checklistIntro" />
      </p>
      <ul className="lt-stack">
        <li data-check="stop">
          {stop
            ? t('stopItem', {
                market: stop.trade.symbol,
                stop: displayAmount(stop.trade.plannedStop ?? ''),
                entry: displayAmount(tradePrice(stop.trade.entryPrice, stop.trade)),
                oneR: usd(stop.oneR),
                withStop: String(figures.withStop),
                read: String(figures.read),
              })
            : t('stopNone', { read: String(figures.read) })}
        </li>
        {size && (
          <li data-check="size">
            {t('sizeItem', {
              market: size.trade.symbol,
              size: displayAmount(size.trade.size),
              entry: displayAmount(tradePrice(size.trade.entryPrice, size.trade)),
              value: usd(size.value),
            })}
          </li>
        )}
        <li data-check="daily-loss" data-state={lossState}>
          {loss}
        </li>
      </ul>
      <a className="lt-link" href="/trade/risk/rules">
        <Copy k="openRules" />
      </a>
    </section>
  );
}
