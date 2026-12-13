import { useState } from 'react';
import { marginModesSchema, type MarginModes } from '@intafaced/contracts/trade-margin-modes';
import type { ApiResult } from '../../../shared/api';
import { usePreferences } from '../../../shared/preferences';
import { Button } from '@intafaced/ui/lit';
import { Failure, Panel } from '../volt/parts';
import { futuresRefusal } from '../../trade';
import { useApi } from '../../session';
import { conventionPath } from './portfolio-paths';
import { portfolioCopy } from './portfolio-copy';

export function AccountModePanel() {
  const { language } = usePreferences();
  const { t } = portfolioCopy.forLocale(language);
  const api = useApi();
  const [answer, setAnswer] = useState<ApiResult<MarginModes> | null>(null);
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    setAsking(true);
    setAnswer(await api.rest('/futures/margin-modes', marginModesSchema));
    setAsking(false);
  };
  const portfolio = answer?.ok ? answer.data.modes.find((row) => row.mode === 'portfolio') : undefined;
  const refusal = portfolio && !portfolio.offered && portfolio.code ? futuresRefusal({ code: portfolio.code }) : null;
  return (
    <Panel title={t('modeTitle')} aria-label={t('modeTitle')}>
      <dl className="lt-kv">
        <div>
          <dt>{t('modeTitle')}</dt>
          <dd data-account-mode="standard">{t('modeStandard')}</dd>
        </div>
      </dl>
      <p className="lt-hint">{t('modeNote')}</p>
      <p>
        <a href={conventionPath('modes')}>{t('modeLink')}</a>
      </p>
      <Button tone="secondary" disabled={asking} onClick={() => void ask()}>
        {t('modeAsk')}
      </Button>
      {answer && !answer.ok && <Failure result={answer} retry={() => void ask()} />}
      {refusal && portfolio?.code && (
        <div role="alert" data-code={portfolio.code}>
          <strong>{refusal.title}</strong>
          <p>{refusal.body}</p>
          <p className="lt-hint">{t('modeCode', { code: portfolio.code })}</p>
        </div>
      )}
      {portfolio?.offered && (
        <p role="alert" data-code="portfolio_offered">
          {t('modeOffered')}
        </p>
      )}
    </Panel>
  );
}
