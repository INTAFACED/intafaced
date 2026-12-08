import { optionsCopy } from './copy';

const RULES = ['Rule call put', 'Rule european', 'Rule expiry', 'Rule collateral', 'Rule fees', 'Rule paper', 'Rule live blocked'] as const;

export function RulesTab() {
  const { t } = optionsCopy.useCopy();
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <h3 className="lt-panel-title">{t('How options work here')}</h3>
      <ul className="lt-note m-0 flex list-disc flex-col gap-2 ps-5">
        {RULES.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
      <p className="lt-small m-0 flex gap-4">
        <a className="lt-link" href="/trade/futures">
          {t('Go to Futures')}
        </a>
        <a className="lt-link" href="/execution">
          {t('Go to Execution')}
        </a>
      </p>
    </div>
  );
}
