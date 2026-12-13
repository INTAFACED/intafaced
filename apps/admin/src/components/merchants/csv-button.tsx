'use client';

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
