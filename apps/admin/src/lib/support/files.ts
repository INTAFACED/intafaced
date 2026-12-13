import type { SupportAttachment, SupportAttachmentScanState } from '@intafaced/contracts';
import { isRecord } from '@intafaced/contracts/guards';

export const FILES_PAGE = 100;

export type TicketFile = SupportAttachment;

export const SCAN_LABEL: Readonly<Record<SupportAttachmentScanState, string>> = {
  scanning: 'Being scanned',
  clean: 'Clean',
  blocked: 'Blocked',
};

export const SCAN_NOTE: Readonly<Record<SupportAttachmentScanState, string>> = {
  scanning: 'The scan has not finished. The file cannot be opened until it does.',
  clean: 'The scan passed. It can be downloaded.',
  blocked: 'The scan refused this file. It is kept out of every download.',
};

export const canOpen = (state: SupportAttachmentScanState): boolean => state === 'clean';

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isFileId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

const STATES: readonly string[] = ['scanning', 'clean', 'blocked'];

export function readTicketFiles(raw: unknown): TicketFile[] | null {
  if (!Array.isArray(raw)) return null;
  const out: TicketFile[] = [];
  for (const row of raw) {
    if (
      !isRecord(row) ||
      Object.keys(row)
        .filter((k) => k !== 'uploadedBy' && k !== 'name')
        .sort()
        .join(',') !== 'byteLength,contentType,createdAt,id,ownerId,scanState,ticketId'
    )
      return null;
    const { id, ticketId, ownerId, contentType, byteLength, scanState, createdAt } = row;
    const uploadedBy = row.uploadedBy ?? null;
    const name = row.name ?? null;
    if (!(name === null || (typeof name === 'string' && name !== ''))) return null;
    if (!isFileId(id) || !isFileId(ticketId) || !isFileId(ownerId)) return null;
    if (!(uploadedBy === null || isFileId(uploadedBy))) return null;
    if (typeof contentType !== 'string' || contentType === '') return null;
    if (typeof byteLength !== 'number' || !Number.isInteger(byteLength) || byteLength < 0) return null;
    if (typeof scanState !== 'string' || !STATES.includes(scanState)) return null;
    if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return null;
    out.push({
      id,
      ticketId,
      ownerId,
      name,
      contentType,
      byteLength,
      scanState: scanState as SupportAttachmentScanState,
      uploadedBy,
      createdAt,
    });
  }
  return out;
}

export interface FileDownload {
  readonly id: string;
  readonly byteLength: number;
  readonly bodyBase64: string;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const downloadServes = (got: FileDownload, attachmentId: string): boolean => got.id === attachmentId && BASE64.test(got.bodyBase64);

export const addedByOperatorOn = (file: TicketFile, ticketId: string): boolean => file.ticketId === ticketId && file.uploadedBy !== null;

export const UPLOAD_TRANSPORT_BYTES = 16 * 1024 * 1024;

const UPLOAD_KEY = /^[A-Za-z0-9:._-]{1,200}$/;
const UPLOAD_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

export const uploadKey = (ticketId: string, digest: string): string => `admin-attach:${ticketId}:${digest}`;

export interface UploadParams {
  readonly ticketId: string;
  readonly clientRequestId: string;
  readonly contentType: string;
}

export function readUploadParams(url: string, contentTypeHeader: string | null): UploadParams | null {
  const query = new URL(url).searchParams;
  const ticketId = query.get('id');
  const clientRequestId = query.get('key');
  const contentType = contentTypeHeader?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isFileId(ticketId) || clientRequestId === null || !UPLOAD_KEY.test(clientRequestId) || !UPLOAD_TYPE.test(contentType)) return null;
  return { ticketId, clientRequestId, contentType };
}

export function addedByLabel(file: TicketFile): string {
  return file.uploadedBy === null ? 'Customer' : `Support · ${file.uploadedBy.slice(0, 8)}`;
}
