import { useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { Button } from '../../shared/ui';
import { useSession } from '../session';
import { decodeBase64, lastFullMonth, monthIsOver, monthRange, saveFile, shortFingerprint } from './screen/statement-model';
import { type LineTotal } from './contracts';
import { LineTotals } from './LineTotals';
import { DepthPanel } from './DepthParts';
import { dayIsOver, endedBy, dayRange, last30Days, STATEMENT_REPORTS, utcDay, type StatementReport } from './statement-centre-model';
import { statementCentreCopy } from './statement-centre-copy';
import { statementDocumentsCopy } from './statement-documents-copy';
import { refusedWords } from './statement-refusals';
import { StatementDocuments } from './StatementDocuments';
import './bank-depth.css';
import { BANK_STATEMENTS_EXPORT, BANK_STATEMENTS_JOBS_CREATE } from '@intafaced/contracts/bank-statements-procedures';
import { DateInput, Radio, Select } from '@intafaced/ui/lit';

type Said =
  | { kind: 'done'; name: string; count: number; fingerprint: string; totals: readonly LineTotal[] | null }
  | { kind: 'asked' }
  | { kind: 'refused'; words: string; code: string | null }
  | null;

/**
 * `/bank/statements` (PF-statements-01): the statement and export centre. One signed door, `bank.statements.export`,
 * makes each file of the person's own posted lines: a month's account statement, the ledger or the trades between two
 * UTC days, or a balance snapshot. A month still running is not offered; every other limit is the bank's, refused in words.
 */
export function StatementCentre() {
  const { t } = statementCentreCopy.useCopy();
  const documents = statementDocumentsCopy.useCopy();
  const { api } = useSession();
  const [version, setVersion] = useState(0);
  const [report, setReport] = useState<StatementReport>('statement');
  const [month, setMonth] = useState(() => lastFullMonth(new Date()));
  const [days, setDays] = useState(() => last30Days(new Date()));
  // A snapshot is of a day that is over: yesterday, in UTC.
  const [asOf, setAsOf] = useState(() => utcDay(new Date(Date.now() - 86_400_000)));
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);

  const range = report === 'statement' ? monthRange(month) : report === 'balances' ? dayRange(asOf, asOf) : dayRange(days.from, days.to);
  const problem =
    report === 'statement'
      ? range === null
        ? t('monthNeeded')
        : !monthIsOver(month, new Date())
          ? t('monthUnfinished')
          : null
      : range === null
        ? report === 'balances'
          ? t('dayNeeded')
          : t('datesNeeded')
        : report === 'balances' && !dayIsOver(asOf, new Date())
          ? t('dayUnfinished')
          : null;

  function choose(next: StatementReport) {
    setReport(next);
    // A month's statement opens as a PDF; dates that may cross months open as a CSV, which any range up to 366 days takes.
    setFormat(next === 'statement' ? 'pdf' : 'csv');
    setSaid(null);
  }
  /** Any change to what is asked clears the last answer, which was about the old choice. */
  function changed<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setSaid(null);
    };
  }

  async function download(event: FormEvent) {
    event.preventDefault();
    if (busy || !range || problem) return;
    setBusy(true);
    setSaid(null);
    const result = await api.call(BANK_STATEMENTS_EXPORT, { from: range.from, to: range.to, format, report });
    setBusy(false);
    if (!result.ok) {
      const code = result.code ?? null;
      setSaid({ kind: 'refused', words: refusedWords(t, code, result.reason), code });
      return;
    }
    const bytes = decodeBase64(result.data.bodyBase64);
    if (!bytes) return setSaid({ kind: 'refused', words: t('unreadable'), code: null });
    saveFile(bytes, result.data.contentType, result.data.filename);
    setSaid({
      kind: 'done',
      name: result.data.filename,
      count: result.data.rowCount,
      fingerprint: shortFingerprint(result.data.sha256),
      totals: result.data.totals ?? null,
    });
  }

  /** The same request, made in the background (PF-statements-02): it appears in the documents below. */
  async function makeLater() {
    if (busy || !range || problem) return;
    setBusy(true);
    setSaid(null);
    const result = await api.call(BANK_STATEMENTS_JOBS_CREATE, { from: range.from, to: endedBy(range.to, new Date()), format, report });
    setBusy(false);
    if (!result.ok) {
      const code = result.code ?? null;
      const words =
        code === 'bank.statement_jobs_unset'
          ? documents.t('off')
          : code === 'bank.statement_job_unfinished'
            ? documents.t('unfinished')
            : refusedWords(t, code, result.reason);
      setSaid({ kind: 'refused', words, code });
      return;
    }
    setSaid({ kind: 'asked' });
    setVersion((n) => n + 1);
  }

  return (
    <DepthPanel title={t('title')} lead={t('notTaxForm')}>
      <form className="lt-stack" data-testid="statement-centre" aria-label={t('title')} onSubmit={(event) => void download(event)}>
        <fieldset className="lt-stack">
          <legend>{t('kind')}</legend>
          <div className="bd-choice-row" role="radiogroup" aria-label={t('kind')}>
            {STATEMENT_REPORTS.map((kind) => (
              <Radio
                key={kind}
                className={`bd-choice ${report === kind ? 'bd-choice--on' : ''}`}
                data-report={kind}
                name="statement-report"
                value={kind}
                checked={report === kind}
                onSelect={() => choose(kind)}
              >
                <strong>{t(`report_${kind}`)}</strong>
                <span className="lt-muted">{t(`report_${kind}_hint`)}</span>
              </Radio>
            ))}
          </div>
        </fieldset>
        {report === 'statement' ? (
          <label className="lt-field">
            <span>{t('month')}</span>
            <DateInput
              type="month"
              value={month}
              max={lastFullMonth(new Date())}
              onChange={(event) => changed(setMonth)(event.target.value)}
            />
          </label>
        ) : report === 'balances' ? (
          <label className="lt-field">
            <span>{t('asOf')}</span>
            <DateInput type="date" value={asOf} onChange={(event) => changed(setAsOf)(event.target.value)} />
          </label>
        ) : (
          <div className="bd-choice-row">
            <label className="lt-field">
              <span>{t('from')}</span>
              <DateInput type="date" value={days.from} onChange={(event) => changed(setDays)({ ...days, from: event.target.value })} />
            </label>
            <label className="lt-field">
              <span>{t('to')}</span>
              <DateInput type="date" value={days.to} onChange={(event) => changed(setDays)({ ...days, to: event.target.value })} />
            </label>
          </div>
        )}
        <Select
          label={t('format')}
          value={format}
          onChange={(value) => changed(setFormat)(value as 'pdf' | 'csv')}
          options={[
            { value: 'pdf', label: 'PDF' },
            { value: 'csv', label: 'CSV' },
          ]}
        />
        <p className="lt-muted">
          {t('noBalance')} {t('utcNote')}
        </p>
        <div className="lt-actions">
          <Button type="submit" variant="secondary" disabled={busy || problem !== null}>
            <Download size={16} aria-hidden="true" />
            {t('download')}
          </Button>
          <Button type="button" variant="ghost" disabled={busy || problem !== null} onClick={() => void makeLater()}>
            {documents.t('makeLater')}
          </Button>
        </div>
        <p role="status" aria-live="polite" data-testid="statement-centre-status">
          {problem ??
            (busy
              ? t('preparing')
              : said?.kind === 'done'
                ? t('done', { name: said.name, count: String(said.count), fingerprint: said.fingerprint })
                : said?.kind === 'asked'
                  ? documents.t('asked')
                  : '')}
        </p>
        {said?.kind === 'done' && said.totals && <LineTotals totals={said.totals} testId="statement-centre-totals" />}
        {said?.kind === 'refused' && (
          <p role="alert" className="error-text" data-code={said.code ?? undefined}>
            {said.words}
          </p>
        )}
      </form>
      <StatementDocuments version={version} />
    </DepthPanel>
  );
}
