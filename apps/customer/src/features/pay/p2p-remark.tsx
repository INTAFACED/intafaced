import { useRef, useState } from 'react';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, TextArea } from '@intafaced/ui/lit';
import { PayFailure, PayState } from './volt/parts';
import type { PersonalPayApi } from './pay-api';
import { remarkCopy } from './p2p-remark-copy';
import type { RemarkCase, Trade } from './schemas';

const REMARK_MAX = 280;

export function PaymentNoteRules({ trade, pay, userId }: { trade: Trade; pay: PersonalPayApi; userId: string | null }) {
  if (userId === null || userId !== trade.buyerId || trade.status !== 'escrowed') return null;
  return <NoteRulesFor method={trade.method} pay={pay} />;
}

const methodKey = (id: string) => id.trim().toLowerCase();

function NoteRulesFor({ method, pay }: { method: string; pay: PersonalPayApi }) {
  const { t } = remarkCopy.useCopy();
  const methods = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  if (methods.resource.status !== 'ready') return null;
  const rows = methods.resource.data.filter((row) => methodKey(row.methodId) === methodKey(method) && row.noteRules);
  const distinct = rows.filter(
    (row, i) => rows.findIndex((other) => JSON.stringify(other.noteRules) === JSON.stringify(row.noteRules)) === i,
  );
  if (distinct.length === 0) return null;
  return (
    <div className="lt-stack" data-testid="order-note-rules">
      <strong>{t('noteTitle')}</strong>
      {distinct.map((row) => (
        <div key={row.country} className="lt-stack" data-testid="order-note-rules-market">
          {distinct.length > 1 && row.country !== '*' ? <span>{row.country}</span> : null}
          <p lang="und">{row.noteRules!.guidance}</p>
          {row.noteRules!.forbidden.length > 0 ? (
            <p data-testid="order-note-forbidden">
              {t('noteForbidden')}: <span lang="und">{row.noteRules!.forbidden.join(', ')}</span>
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ReportRemark({ trade, pay, userId }: { trade: Trade; pay: PersonalPayApi; userId: string | null }) {
  if (trade.escrowedAt === null || trade.status === 'created') return null;
  return <RemarkSection trade={trade} pay={pay} userId={userId} />;
}

function RemarkSection({ trade, pay, userId }: { trade: Trade; pay: PersonalPayApi; userId: string | null }) {
  const own = useResource((signal) => pay.remarkCase(trade.id, signal), `pay:order-remark:${userId}:${trade.id}`);
  const [answered, setAnswered] = useState<RemarkCase | null>(null);
  const isSeller = userId !== null && userId === trade.sellerId;
  return (
    <PayState resource={own.resource} retry={own.reload}>
      {({ mine, againstMe }) => (
        <>
          {againstMe ? <ReportedAgainstMe caseId={againstMe.caseId} /> : null}
          {!isSeller ? null : (answered ?? mine) ? (
            <RemarkCaseOpened report={(answered ?? mine)!} />
          ) : (
            <RemarkForm trade={trade} pay={pay} onOpened={setAnswered} />
          )}
        </>
      )}
    </PayState>
  );
}

function ReportedAgainstMe({ caseId }: { caseId: string }) {
  const { t } = remarkCopy.useCopy();
  return (
    <p role="status" data-testid="order-remark-against-me" data-case-id={caseId}>
      {t('againstMe')}
    </p>
  );
}

function RemarkCaseOpened({ report }: { report: RemarkCase }) {
  const { t } = remarkCopy.useCopy();
  return (
    <p role="status" data-testid="order-remark-case" data-case-id={report.id}>
      {t('reported')}
    </p>
  );
}

function RemarkForm({ trade, pay, onOpened }: { trade: Trade; pay: PersonalPayApi; onOpened: (report: RemarkCase) => void }) {
  const { t } = remarkCopy.useCopy();
  const [remark, setRemark] = useState('');
  const sent = useRef<{ quote: string; caseId: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const quoted = remark.trim();
  const tooLong = quoted.length > REMARK_MAX;
  const refusal =
    failure?.code === 'p2p.remark_case_exists'
      ? t('exists')
      : failure?.code === 'p2p.remark_invalid'
        ? t('invalid', { max: String(REMARK_MAX) })
        : null;
  const send = async () => {
    if (sent.current?.quote !== quoted) sent.current = { quote: quoted, caseId: crypto.randomUUID() };
    setSending(true);
    setFailure(null);
    const result = await pay.reportSensitiveRemark(trade.id, sent.current.caseId, quoted);
    setSending(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onOpened(result.data);
  };
  return (
    <details className="lt-stack" data-testid="order-remark-report">
      <summary>{t('title')}</summary>
      <p className="lt-muted">{t('why')}</p>
      <form
        className="lt-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <TextArea label={t('remark')} value={remark} onChange={setRemark} />
        {quoted === '' ? (
          <p className="lt-muted">{t('remarkMissing')}</p>
        ) : tooLong ? (
          <p className="lt-muted">{t('tooLong', { max: String(REMARK_MAX) })}</p>
        ) : null}
        <Button type="submit" tone="secondary" disabled={sending || quoted === '' || tooLong}>
          {t('report')}
        </Button>
      </form>
      {refusal ? (
        <p className="lt-refusal" role="status">
          {refusal}
        </p>
      ) : failure ? (
        <PayFailure result={failure} retry={send} />
      ) : null}
    </details>
  );
}
