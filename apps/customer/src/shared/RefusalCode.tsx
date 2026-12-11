import { shownCode } from './reference';

export function RefusalCode({
  code,
  line,
  className,
}: {
  code: string | null | undefined;
  line: (code: string) => string;
  className?: string;
}) {
  if (!code) return null;
  const shown = shownCode(code);
  return (
    <small className={className} data-code={code}>
      {shown ? line(shown) : null}
    </small>
  );
}
