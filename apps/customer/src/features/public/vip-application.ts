import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Fetcher } from '../../data/poll';
import { applicationSchema, vipApplicationReplySchema, vipApplicationsSchema } from '@intafaced/contracts/customer-public-vip-application';
export { vipApplicationsSchema } from '@intafaced/contracts/customer-public-vip-application';

export type VipApplications = z.infer<typeof vipApplicationsSchema>;
export type VipApplication = z.infer<typeof applicationSchema>;

const VIP_APPLICATIONS = '/vip/applications';

export const vipApplicationsFetcher =
  (api: ApiClient): Fetcher<VipApplications> =>
  (signal) =>
    api.rest(VIP_APPLICATIONS, vipApplicationsSchema, { signal });

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function vipRequestId(bytes: Uint8Array, fileName: string, note: string, after: string): Promise<string> {
  const noteBytes = new TextEncoder().encode(`\n${fileName.trim()}\n${note.trim()}\n${after}`);
  const joined = new Uint8Array(bytes.length + noteBytes.length);
  joined.set(bytes);
  joined.set(noteBytes, bytes.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', joined));
  return `proof-${Array.from(digest.subarray(0, 20), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const fileType = (file: { type: string }): string => file.type.trim() || 'application/octet-stream';

export async function sendVipApplication(
  api: ApiClient,
  file: { name: string; type: string; bytes: Uint8Array },
  note: string,
  after: string,
): Promise<ApiResult<{ application: VipApplication }>> {
  return api.rest(VIP_APPLICATIONS, vipApplicationReplySchema, {
    method: 'POST',
    body: {
      requestId: await vipRequestId(file.bytes, file.name, note, after),
      proof: { fileName: file.name, contentType: fileType(file), bytesBase64: toBase64(file.bytes) },
      ...(note.trim() ? { note: note.trim() } : {}),
    },
  });
}

const TYPE_NAMES: Readonly<Record<string, string>> = { 'application/pdf': 'PDF', 'image/png': 'PNG', 'image/jpeg': 'JPEG' };

export const typeName = (type: string): string => TYPE_NAMES[type] ?? type;

export function sizeName(bytes: number): string {
  const units: Array<[number, string]> = [
    [1024 * 1024, 'MB'],
    [1024, 'KB'],
  ];
  for (const [unit, label] of units) {
    if (bytes >= unit) return `${Math.floor((bytes / unit) * 10) / 10} ${label}`;
  }
  return `${bytes} bytes`;
}
