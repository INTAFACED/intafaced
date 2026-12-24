import { CsvExport } from './CsvExport';
import { sourceCsv, sourceCsvCount } from './activity-csv';
import type { SourceLine } from './activity-sources';

export function SourceActivityExport({
  shown,
  title,
  state,
}: {
  shown: readonly SourceLine[];
  title: (line: SourceLine) => string;
  state: (line: SourceLine) => string;
}) {
  return <CsvExport kind="activity" count={sourceCsvCount(shown)} make={() => sourceCsv(shown, title, state)} />;
}
