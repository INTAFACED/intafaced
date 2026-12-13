import { classifyRefusal } from '../data/refusal-codes';
import { uiCopy } from './ui-copy';

export function RefusalReference({ code }: { code: string | null | undefined }) {
  const { t, languageFor } = uiCopy.useCopy();
  if (!code || classifyRefusal(code) === 'verify') return null;
  return (
    <small className="lt-ref" data-testid="refusal-reference">
      <span lang={languageFor('reference')}>{t('reference')}</span> · <code lang="zxx">{code}</code>
    </small>
  );
}
