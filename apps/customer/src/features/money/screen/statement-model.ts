export type StatementRange = { from: string; to: string };

export function monthRange(month: string): StatementRange | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  const start = Date.UTC(year, index, 1);
  const end = Date.UTC(year, index + 1, 1) - 1;
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() };
}

export function lastFullMonth(now: Date): string {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthIsOver(month: string, now: Date): boolean {
  const range = monthRange(month);
  return range !== null && Date.parse(range.to) < now.getTime();
}

export function decodeBase64(text: string): Uint8Array | null {
  try {
    const raw = atob(text);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function shortFingerprint(sha256: string): string {
  return (sha256.match(/.{1,4}/g) ?? []).slice(0, 3).join(' ');
}

export function saveFile(bytes: Uint8Array, contentType: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: contentType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
