import { uiCopy } from './ui-copy';

/** A refusal's code for support, always labelled: "Reference · auth.invalid_credentials", never the bare code under a message. */
export function RefusalReference({ code }: { code: string }) {
  const { t, languageFor } = uiCopy.useCopy();
  return (
    <small className="lt-ref" data-testid="refusal-reference">
      <span lang={languageFor('reference')}>{t('reference')}</span> · <span lang="zxx">{code}</span>
    </small>
  );
}
