import type { ApiResult } from '../../shared/api';
import { academyLmsCopy as copy } from './academy-lms-copy';
import { academyRefusalText } from './academy-flows';
import { FailureNote } from './volt-parts';

export function AcademyRefusal({ failure, retry }: { failure: Extract<ApiResult<never>, { ok: false }>; retry?: () => void }) {
  const { t } = copy.useCopy();
  const words = academyRefusalText(failure, t);
  if (words === null) return <FailureNote result={failure} retry={retry} />;
  return (
    <div data-testid="failure" className="lt-refusal" role="status">
      <p className="lt-refusal-body">{words}</p>
    </div>
  );
}
