import type { QuantBacktestInput, QuantBacktestResult, QuantChanceTogether, QuantSearchResult } from '@intafaced/contracts/quant-algo';
import {
  QUANT_BACKTEST_CHANCE,
  QUANT_BACKTEST_HISTORY,
  QUANT_BACKTEST_RESULT,
  QUANT_BACKTEST_SEARCH,
} from '@intafaced/contracts/quant-backtest-procedures';
import { useState } from 'react';
import { Checkbox } from '@intafaced/ui/lit';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, DataTable, Failure, Field, Loading } from '../../shared/ui';
import { Read } from '../more';
import { useApi } from '../session';
import { backtestCopy } from './backtest-copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
/** How many of the account's newest runs the check-together list offers; the service takes at most 25 at once. */
const TOGETHER_PAGE = 24;

/** The bar counts typed into a search list, comma-separated; blanks between commas are dropped. */
const barsOf = (text: string) =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * J-algo-dev-02 #9: a run that filled an exit inside a bar says that such fills overstate grid, martingale and scalping
 * strategies, with its own return beside the same run with every such fill at the next bar's open.
 */
export function InsideBarNotice({ result }: { result: QuantBacktestResult }) {
  const { t } = backtestCopy.useCopy();
  const run = result.nextOpenRun;
  if (!run || run.insideBarFills === 0) return null;
  const own = result.metrics.returns.netPercent.value ?? t('notSet');
  const nextOpen = run.returnPercent.value ?? t('notSet');
  return (
    <p
      role="note"
      data-testid="quant-inside-bar-notice"
      data-fills={run.insideBarFills}
      data-return={result.metrics.returns.netPercent.value ?? ''}
      data-next-open-return={run.returnPercent.value ?? ''}
    >
      {t('insideBarNotice', { fills: run.insideBarFills, own, nextOpen })}
    </p>
  );
}

/**
 * J-algo-dev-02 #8: a search over the signal's averages, on the inputs the form holds. Each variant is a stored run; a
 * row opens it like the run history does.
 */
export function SearchPanel({
  request,
  onOpen,
}: {
  request: (QuantBacktestInput & { strategyId: string }) | null;
  onOpen: (result: QuantBacktestResult) => void;
}) {
  const api = useApi();
  const { t } = backtestCopy.useCopy();
  const [fast, setFast] = useState('');
  const [slow, setSlow] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<QuantSearchResult | null>(null);
  const [failure, setFailure] = useState<Failed | null>(null);

  async function search() {
    if (!request || busy) return;
    setBusy(true);
    setFailure(null);
    const res = await api.call(QUANT_BACKTEST_SEARCH, { ...request, grid: { fast: barsOf(fast), slow: barsOf(slow) } });
    setBusy(false);
    if (res.ok) setFound(res.data);
    else setFailure(res);
  }
  async function open(runId: string) {
    setFailure(null);
    const res = await api.call(QUANT_BACKTEST_RESULT, { runId });
    if (res.ok) onOpen(res.data);
    else setFailure(res);
  }

  return (
    <fieldset className="quant-account" data-testid="quant-search">
      <legend>{t('searchTitle')}</legend>
      <p className="lt-muted">{t('searchIntro')}</p>
      <Field label={t('searchFast')} value={fast} onChange={(e) => setFast(e.target.value)} inputMode="numeric" maxLength={120} />
      <Field label={t('searchSlow')} value={slow} onChange={(e) => setSlow(e.target.value)} inputMode="numeric" maxLength={120} />
      <Button type="button" disabled={busy || !request} onClick={() => void search()} data-testid="quant-search-run">
        {t('searchRun')}
      </Button>
      {busy && <Loading label={t('searchRunning')} />}
      {failure && <Failure result={failure} />}
      {found && (
        <div data-testid="quant-search-result" data-count={found.variants.length}>
          <p>{t('searchVariants', { count: found.variants.length })}</p>
          <DataTable headers={[t('searchPair'), t('searchReturn'), t('searchVerdict'), t('runActions')]} label={t('searchTitle')}>
            {found.variants.map((variant) => (
              <tr
                key={variant.runId}
                data-testid="quant-search-variant"
                data-run-id={variant.runId}
                data-fast={variant.fast}
                data-slow={variant.slow}
                data-count={variant.variantCount ?? ''}
              >
                <td lang="zxx">
                  {variant.fast} / {variant.slow}
                </td>
                <td lang="zxx">{variant.returnPercent.value ?? t('notSet')}</td>
                <td>{t(`v_${variant.verdict}`)}</td>
                <td>
                  <Button type="button" variant="secondary" onClick={() => void open(variant.runId)}>
                    {t('searchOpen')}
                  </Button>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      )}
    </fieldset>
  );
}

/**
 * J-algo-dev-02 #8: this run checked against chance with others of the account's, each p-value Holm-corrected for how
 * many are checked together. A blank maximum p-value refuses by name.
 */
export function ChanceTogether({ result }: { result: QuantBacktestResult }) {
  const api = useApi();
  const { t } = backtestCopy.useCopy();
  const list = useResource(
    (signal) => api.call(QUANT_BACKTEST_HISTORY, { limit: TOGETHER_PAGE }, { signal }),
    `quant-chance-together:${result.runId}`,
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<QuantChanceTogether | null>(null);
  const [failure, setFailure] = useState<Failed | null>(null);

  async function check() {
    if (busy || !picked.length) return;
    setBusy(true);
    setFailure(null);
    const res = await api.call(QUANT_BACKTEST_CHANCE, { runIds: [result.runId, ...picked] });
    setBusy(false);
    if (res.ok) setChecked(res.data);
    else setFailure(res);
  }
  const toggle = (runId: string) => {
    setChecked(null);
    setPicked((now) => (now.includes(runId) ? now.filter((id) => id !== runId) : [...now, runId]));
  };

  return (
    <section aria-label={t('togetherTitle')} data-testid="quant-chance-together">
      <h4>{t('togetherTitle')}</h4>
      <p className="lt-muted">{t('togetherIntro')}</p>
      <Read resource={list.resource} retry={list.reload}>
        {(data) => {
          const others = data.runs.filter((row) => row.runId !== result.runId && row.outcome === 'ok');
          if (!others.length) return <p className="lt-muted">{t('togetherNone')}</p>;
          return (
            <ul className="quant-checks">
              {others.map((row) => (
                <li key={row.runId} data-testid="quant-chance-pick" data-run-id={row.runId}>
                  <Checkbox checked={picked.includes(row.runId)} onCheckedChange={() => toggle(row.runId)}>
                    {t('togetherPick', { label: row.label ?? row.runId })}
                  </Checkbox>
                </li>
              ))}
            </ul>
          );
        }}
      </Read>
      <Button type="button" disabled={busy || !picked.length} onClick={() => void check()} data-testid="quant-chance-run">
        {t('togetherRun')}
      </Button>
      {failure &&
        (failure.message.startsWith('quant.chance_p_value_unset') ? (
          <p role="alert" data-testid="quant-chance-unset">
            {t('togetherUnset')}
          </p>
        ) : (
          <Failure result={failure} />
        ))}
      {checked && (
        <>
          <p data-testid="quant-chance-max" data-max={checked.maxPValue}>
            {t('togetherMax', { max: checked.maxPValue })}
          </p>
          <DataTable headers={[t('togetherRunId'), t('togetherP'), t('togetherHolm'), t('togetherReading')]} label={t('togetherTitle')}>
            {checked.rows.map((row) => (
              <tr
                key={row.runId}
                data-testid="quant-chance-row"
                data-run-id={row.runId}
                data-p={row.pValue}
                data-holm={row.holmPValue}
                data-distinguishable={String(row.distinguishable)}
              >
                <td lang="zxx">{row.runId}</td>
                <td lang="zxx">{row.pValue}</td>
                <td lang="zxx">{row.holmPValue}</td>
                <td>{row.distinguishable ? t('togetherYes') : t('togetherNo')}</td>
              </tr>
            ))}
          </DataTable>
        </>
      )}
    </section>
  );
}
