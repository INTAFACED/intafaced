import { useId, useState } from 'react';
import { ChooseField, Door, Fields, Icon, Key, Sheet, TextField } from '@intafaced/ui/app';
import { refusalCopy } from './deps';
import { moneyCopy } from './copy';
import { activityPageCopy } from './activity-page-copy';
import { monthName } from './activity-time';
import { decodeBase64, lastFullMonth, monthIsOver, monthRange, saveFile, shortFingerprint } from './statement-model';
import { useSession } from '../../session';
import { statementCentreCopy } from '../statement-centre-copy';
import { betaDropsLink } from '../../../app/beta-links';
import { BANK_STATEMENTS_EXPORT } from '@intafaced/contracts/bank-statements-procedures';

const FORMATS = [
  { value: 'pdf', label: 'PDF' },
  { value: 'csv', label: 'CSV' },
] as const;

type Outcome = { kind: 'done'; filename: string; rows: number; fingerprint: string } | { kind: 'error'; words: string } | null;

export function StatementSheet({ onClose }: { onClose: () => void }) {
  const { t } = moneyCopy.useCopy();
  const page = activityPageCopy.useCopy();
  const centre = statementCentreCopy.useCopy();
  const { api } = useSession();
  const form = useId();
  const [month, setMonth] = useState(() => lastFullMonth(new Date()));
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const range = monthRange(month);
  const over = monthIsOver(month, new Date());
  const problem = range === null ? t('Statement month needed') : !over ? t('Statement month unfinished') : null;

  async function download() {
    if (busy || !range || !over) return;
    setBusy(true);
    setOutcome(null);
    const result = await api.call(BANK_STATEMENTS_EXPORT, { from: range.from, to: range.to, format });
    setBusy(false);
    if (!result.ok) {
      const code = result.code ?? '';
      const words =
        code === 'bank.statement_too_large'
          ? t('Statement too large')
          : code === 'bank.statement_unavailable'
            ? t('Statement unavailable')
            : refusalCopy(code || result.reason).title;
      setOutcome({ kind: 'error', words });
      return;
    }
    const bytes = decodeBase64(result.data.bodyBase64);
    if (!bytes) {
      setOutcome({ kind: 'error', words: t('Statement unreadable') });
      return;
    }
    saveFile(bytes, result.data.contentType, result.data.filename);
    setOutcome({
      kind: 'done',
      filename: result.data.filename,
      rows: result.data.rowCount,
      fingerprint: shortFingerprint(result.data.sha256),
    });
  }

  return (
    <Sheet
      title={range ? page.t('Statement, {month}', { month: monthName(month) }) : page.t('Statement')}
      onClose={onClose}
      test={false}
      foot={
        <div className="app-actfoot">
          <span className="app-grow" />
          <Key variant="lime" type="submit" form={form} aria-disabled={busy || problem !== null || undefined}>
            <Icon name="deposit" small />
            {t('Download statement')}
          </Key>
        </div>
      }
    >
      <form
        id={form}
        className="app-actform"
        aria-label={t('Statement')}
        onSubmit={(event) => {
          event.preventDefault();
          void download();
        }}
      >
        <p className="app-label app-t2">{t('Statement hint')}</p>
        <Fields two>
          <TextField
            label={t('Statement month')}
            type="month"
            value={month}
            max={lastFullMonth(new Date())}
            onChange={(event) => setMonth(event.target.value)}
          />
          <ChooseField
            label={t('Statement format')}
            value={format}
            options={FORMATS}
            onChange={(value) => setFormat(value as 'pdf' | 'csv')}
          />
        </Fields>
        <p className="app-label app-t2" role="status" aria-live="polite">
          {problem ??
            (busy
              ? t('Statement preparing')
              : outcome?.kind === 'done'
                ? t('Statement done', { name: outcome.filename, count: outcome.rows, fingerprint: outcome.fingerprint })
                : outcome?.kind === 'error'
                  ? outcome.words
                  : '')}
        </p>
        {betaDropsLink('/bank/statements') ? null : <Door href="/bank/statements">{centre.t('activityLink')}</Door>}
      </form>
    </Sheet>
  );
}
