// volt-room: /pay/products/import
// volt-room: portal:product-import
import { useState, type ChangeEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import {
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_CHARS,
  PRODUCT_IMPORT_MAX_ROWS,
  type MerchantProduct,
  type ProductImport as ImportAnswer,
  type ProductImportProblem,
} from '@intafaced/contracts/merchant-catalog';
import type { PortalApi } from '../api';
import { DateTime } from '../ui/DateTime';
import { FlowRoom } from '../volt/FlowRoom';
import { Empty, EntityList, LinkButton, Section } from '../volt/parts';
import { useMayAddProducts } from './access';
import { inMode, useCatalogMode } from './mode';
import { catalogCopy as c } from './copy';
import { localeNumber } from '@intafaced/i18n/display';

const productHref = (id: string) => `/pay/products/${encodeURIComponent(id)}`;

export function ProductImportRoom({ portal }: { portal: PortalApi }) {
  return <FlowRoom need="products.read">{() => <ProductImport portal={portal} />}</FlowRoom>;
}

function ProductImport({ portal }: { portal: PortalApi }) {
  const { t } = c.useCopy();
  const may = useMayAddProducts();
  const [mode] = useCatalogMode();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [answer, setAnswer] = useState<ImportAnswer | null>(null);
  const [busy, setBusy] = useState<'check' | 'import' | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  async function picked(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    setAnswer(null);
    setRefused(null);
    setFile(null);
    setNote(null);
    if (!chosen) return;
    const text = chosen.size > PRODUCT_IMPORT_MAX_CHARS * 4 ? null : await chosen.text();
    if (text === null || text.length > PRODUCT_IMPORT_MAX_CHARS) {
      setNote(t('importTooLarge', { max: localeNumber(PRODUCT_IMPORT_MAX_CHARS, undefined, 'en') }));
      return;
    }
    setFile({ name: chosen.name, text });
  }

  async function send(commit: boolean) {
    if (!file) return;
    setBusy(commit ? 'import' : 'check');
    setRefused(null);
    try {
      const result = await portal.importProducts({ csv: file.text, commit, ...(mode === 'test' ? { mode } : {}) });
      if (result.ok) setAnswer(result.data);
      else {
        setRefused(result.message);
        setAnswer(null);
      }
    } finally {
      setBusy(null);
    }
  }

  if (!may.allowed) return <Empty title={t('importTitle')}>{t(may.unverified ? 'emptyBodyUnverified' : 'emptyBodyReadOnly')}</Empty>;
  return (
    <Section title={t('importTitle')} description={t('importPurpose')}>
      <div data-testid="form-stack" className="lt-stack">
        {mode === 'test' && (
          <p className="lt-callout" role="note">
            {t('testCatalogueImportNote')}
          </p>
        )}
        <ImportFormat />
        <Field
          label={t('importFile')}
          hint={t('importFileHint', { rows: String(PRODUCT_IMPORT_MAX_ROWS) })}
          type="file"
          accept=".csv,text/csv"
          disabled={busy !== null}
          onChange={(e) => void picked(e)}
        />
        {note && (
          <p className="lt-callout lt-callout-bad" role="alert">
            {note}
          </p>
        )}
        {file && !answer && (
          <div className="lt-actions">
            <Button tone="primary" disabled={busy !== null} onClick={() => void send(false)}>
              {busy === 'check' ? t('importChecking') : t('importCheck')}
            </Button>
          </div>
        )}
        {refused && (
          <p className="lt-callout lt-callout-bad" role="alert">
            {refused}
          </p>
        )}
        {file && answer && <ImportAnswerView answer={answer} busy={busy} onImport={() => void send(true)} />}
      </div>
    </Section>
  );
}

function ImportFormat() {
  const { t } = c.useCopy();
  return (
    <div className="lt-stack">
      <p className="lt-muted">{t('importFormat')}</p>
      <p className="lt-muted">{t('importEditedNote')}</p>
      <EntityList
        label={t('importColumnsLabel')}
        rows={PRODUCT_IMPORT_COLUMNS}
        rowKey={(column) => column}
        columns={[
          { header: t('importColColumn'), cell: (column) => <code>{column}</code> },
          { header: t('importColMeaning'), cell: (column) => t(`importColumn_${column}`) },
        ]}
      />
    </div>
  );
}

function ImportAnswerView({ answer, busy, onImport }: { answer: ImportAnswer; busy: 'check' | 'import' | null; onImport: () => void }) {
  const { t } = c.useCopy();
  const [mode] = useCatalogMode();
  if (answer.imported)
    return (
      <div className="lt-stack">
        <p className="lt-note-good" role="status">
          {answer.replayed
            ? t(answer.rows === 1 ? 'importReplayedOne' : 'importReplayed', { count: String(answer.rows) })
            : t(answer.rows === 1 ? 'importDoneOne' : 'importDone', { count: String(answer.rows) })}
        </p>
        {answer.importedAt && (
          <p className="lt-muted">
            {t('importedAt')} <DateTime value={answer.importedAt} />
          </p>
        )}
        {answer.products.length < answer.rows && <p className="lt-muted">{t('importSomeDeleted')}</p>}
        <ImportedProducts products={answer.products} />
        <div className="lt-actions">
          <LinkButton href={inMode('/pay/products', mode)}>{t('importBack')}</LinkButton>
        </div>
      </div>
    );
  if (answer.problemCount > 0)
    return (
      <div className="lt-stack">
        <p className="lt-callout lt-callout-bad" role="alert">
          {t(answer.problemCount === 1 ? 'importProblemsOne' : 'importProblems', { count: String(answer.problemCount) })}
        </p>
        <ProblemList problems={answer.problems} />
        {answer.problemCount > answer.problems.length && (
          <p className="lt-muted">{t('importProblemsMore', { shown: String(answer.problems.length) })}</p>
        )}
      </div>
    );
  return (
    <div className="lt-stack">
      <p className="lt-note-good" role="status">
        {t(answer.rows === 1 ? 'importReadyOne' : 'importReady', { count: String(answer.rows) })}
      </p>
      <div className="lt-actions">
        <Button tone="primary" disabled={busy !== null} onClick={onImport}>
          {busy === 'import'
            ? t('importImporting')
            : t(answer.rows === 1 ? 'importCommitOne' : 'importCommit', { count: String(answer.rows) })}
        </Button>
      </div>
    </div>
  );
}

function ProblemList({ problems }: { problems: readonly ProductImportProblem[] }) {
  const { t } = c.useCopy();
  return (
    <EntityList
      label={t('importProblemsLabel')}
      rows={problems}
      rowKey={(p) => `${p.line}:${p.column ?? ''}:${p.problem}`}
      columns={[
        { header: t('importColLine'), cell: (p) => p.line },
        { header: t('importColColumn'), cell: (p) => (p.column ? <code>{p.column}</code> : t('importWholeLine')) },
        { header: t('importColProblem'), cell: (p) => t(`importProblem_${p.problem}`) },
      ]}
    />
  );
}

function ImportedProducts({ products }: { products: readonly MerchantProduct[] }) {
  const { t } = c.useCopy();
  return (
    <EntityList
      label={t('importedLabel')}
      rows={products}
      rowKey={(row) => row.id}
      href={(row) => productHref(row.id)}
      columns={[
        { header: t('colName'), cell: (row) => <strong>{row.name}</strong> },
        { header: t('colType'), cell: (row) => t(`type_${row.type}`) },
        { header: t('colId'), cell: (row) => <code>{row.productKey}</code> },
      ]}
    />
  );
}
