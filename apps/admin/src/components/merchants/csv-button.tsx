'use client';

/**
 * Downloads a CSV the server already built, exactly as shown (with generated-at and as-of lines). Nothing is fetched.
 * `className` is the button kit of the room it sits in: the merchant rooms' `mp-btn`, or the console kit's `adm-btn`.
 */
export function CsvButton({
  csv,
  filename,
  count,
  className = 'mp-btn',
}: {
  csv: string;
  filename: string;
  count: number;
  className?: 'mp-btn' | 'adm-btn';
}) {
  function download() {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <button
      type="button"
      className={className}
      onClick={download}
      disabled={count === 0}
      title={count === 0 ? 'Nothing to export.' : undefined}
    >
      Export CSV ({count})
    </button>
  );
}
