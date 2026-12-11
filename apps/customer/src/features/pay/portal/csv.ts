const FORMULA_START = /^[=+@\t\r-]/;
export function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = FORMULA_START.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}
export function buildCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  meta: { generatedAt: string; asOf: string },
) {
  const all = [[...headers, 'generated_at', 'as_of'], ...rows.map((r) => [...r, meta.generatedAt, meta.asOf])];
  return all.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
