import { shownCode } from './reference';
import { uiCopy } from './ui-copy';

/**
 * A refusal's code line ("Reference: rail.bank"), drawn only when the page shows that code (`shownCode`): a Bank refusal
 * no step names ends in plain words, its code kept on `data-code` for support and tests. Without `line` it reads
 * "Reference · <code>" in the shared words, so no room prints a bare code.
 */
export function RefusalCode({
  code,
  line,
  className,
}: {
  code: string | null | undefined;
  line?: (code: string) => string;
  className?: string;
}) {
  const { t, languageFor } = uiCopy.useCopy();
  if (!code) return null;
  const shown = shownCode(code);
  return (
    <small className={className} data-code={code}>
      {shown === null ? null : line ? (
        line(shown)
      ) : (
        <>
          <span lang={languageFor('reference')}>{t('reference')}</span> · <code lang="zxx">{shown}</code>
        </>
      )}
    </small>
  );
}
