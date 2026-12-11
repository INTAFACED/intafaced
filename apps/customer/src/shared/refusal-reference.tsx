import { uiCopy } from './ui-copy';

/** A refusal's code for support, always labelled: "Reference · auth.invalid_credentials", never the bare code under a message.
 *  The code stays a `<code>`, as a bare one was, so a reader of the refusal's code finds it where it was. No code, nothing
 *  drawn. */
export function RefusalReference({ code }: { code: string | null | undefined }) {
  const { t, languageFor } = uiCopy.useCopy();
  if (!code) return null;
  return (
    <small className="lt-ref" data-testid="refusal-reference">
      <span lang={languageFor('reference')}>{t('reference')}</span> · <code lang="zxx">{code}</code>
    </small>
  );
}
