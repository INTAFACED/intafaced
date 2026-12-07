import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { csvFileName } from './activity-csv';
import { moneyCopy } from './copy';

/** Hands the browser a text file to save, named `name`. */
function saveText(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Export CSV for a list already on screen: the file holds exactly the rows the filters show, made by `make`. With no rows
 * it downloads nothing and says so.
 */
export function CsvExport({ count, make, kind }: { count: number; make: () => string; kind: 'activity' | 'trades' }) {
  const { t } = moneyCopy.useCopy();
  const [state, setState] = useState<{ said: 'note' | 'done' | 'nothing' | 'failed'; count: number }>({ said: 'note', count: 0 });
  function download() {
    if (count === 0) return setState({ said: 'nothing', count: 0 });
    try {
      saveText(make(), csvFileName(new Date(), kind));
      setState({ said: 'done', count });
    } catch {
      setState({ said: 'failed', count: 0 });
    }
  }
  return (
    <div data-testid="money-export" className="lt-row">
      <Button tone="secondary" onClick={download}>
        <Download size={16} aria-hidden="true" />
        {t('Export CSV')}
      </Button>
      <p className="lt-hint" role="status" aria-live="polite">
        {state.said === 'done'
          ? t('Export done', { count: state.count })
          : state.said === 'nothing'
            ? t('Export nothing')
            : state.said === 'failed'
              ? t('Export failed')
              : t('Export note')}
      </p>
    </div>
  );
}
