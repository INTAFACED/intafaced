import type { SupportAttachmentLimits, SupportAttachmentScanState } from '@intafaced/contracts/support-attachments';
import type { RefusalKey } from './support-refusal';
import { deskCopy } from './support-desk-copy';
import { fileSizeLabel } from './support-attach';

export type AttachLimitsView =
  | { readonly kind: 'ready'; readonly maxBytes: number; readonly maxCount: number; readonly types: readonly string[] }
  | { readonly kind: 'off' };

export function attachLimitsView(limits: SupportAttachmentLimits): AttachLimitsView {
  if (limits.missing !== null || limits.maxBytes === null || limits.maxCount === null || limits.allowedTypes === null)
    return { kind: 'off' };
  return { kind: 'ready', maxBytes: limits.maxBytes, maxCount: limits.maxCount, types: limits.allowedTypes };
}

const TYPE_LABEL: Readonly<Record<string, string>> = { 'image/jpeg': 'JPG', 'image/svg+xml': 'SVG', 'text/plain': 'TXT' };
export const fileTypeLabel = (type: string): string => TYPE_LABEL[type] ?? (type.split('/')[1] ?? type).toUpperCase();

export function limitsValues(view: Extract<AttachLimitsView, { kind: 'ready' }>): { count: string; size: string; types: string } {
  const types = view.types.map(fileTypeLabel);
  const last = types.pop() ?? '';
  return {
    count: String(view.maxCount),
    size: fileSizeLabel(view.maxBytes),
    types: types.length ? deskCopy.t('attachTypes', { types: types.join(', '), last }) : last,
  };
}

export function precheckFile(view: AttachLimitsView | null, file: { contentType: string; byteLength: number }): RefusalKey | null {
  if (!view || view.kind !== 'ready') return null;
  if (file.byteLength > view.maxBytes) return 'refuseAttachLarge';
  if (!view.types.includes(file.contentType)) return 'refuseAttachType';
  return null;
}

export const SCAN_STATE_KEY = {
  scanning: 'scanStateScanning',
  clean: 'scanStateClean',
  blocked: 'scanStateBlocked',
} as const satisfies Record<SupportAttachmentScanState, string>;

export const canDownload = (state: SupportAttachmentScanState): boolean => state === 'clean';

export function saveBase64(bodyBase64: string, id: string): boolean {
  try {
    const binary = atob(bodyBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `attachment-${id.slice(0, 8)}`;
    link.click();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
