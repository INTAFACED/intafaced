import { isRecord } from '@intafaced/contracts/guards';

const KYC_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

const VIEWABLE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export interface OpenedDocument {
  readonly id: string;
  readonly userId: string;
  readonly contentType: string;
  readonly byteLength: number;
  readonly storedBy: string | null;
  readonly createdAt: string;
  readonly bytesBase64: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CONTENT_TYPE = /^[^\r\n]{1,128}$/;

function decodedLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export function readOpenedDocument(raw: unknown): OpenedDocument | null {
  if (!isRecord(raw)) return null;
  const { id, userId, contentType, byteLength, storedBy, createdAt, bytesBase64 } = raw;
  if (typeof id !== 'string' || !UUID.test(id) || typeof userId !== 'string' || !UUID.test(userId)) return null;
  if (typeof contentType !== 'string' || !CONTENT_TYPE.test(contentType)) return null;
  if (typeof byteLength !== 'number' || !Number.isInteger(byteLength) || byteLength < 1 || byteLength > KYC_DOCUMENT_MAX_BYTES) return null;
  if (!(storedBy === null || typeof storedBy === 'string') || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)))
    return null;
  if (typeof bytesBase64 !== 'string' || !BASE64.test(bytesBase64) || decodedLength(bytesBase64) !== byteLength) return null;
  return { id, userId, contentType, byteLength, storedBy, createdAt, bytesBase64 };
}

export function mediaType(contentType: string): string {
  return contentType.split(';')[0]!.trim().toLowerCase();
}

export function viewableImage(document: Pick<OpenedDocument, 'contentType'>): boolean {
  return (VIEWABLE_IMAGE_TYPES as readonly string[]).includes(mediaType(document.contentType));
}

export function savedName(document: Pick<OpenedDocument, 'id' | 'contentType'>): string {
  const type = mediaType(document.contentType);
  const ext =
    type === 'application/pdf'
      ? 'pdf'
      : type === 'image/png'
        ? 'png'
        : type === 'image/jpeg'
          ? 'jpg'
          : type === 'image/webp'
            ? 'webp'
            : type === 'image/gif'
              ? 'gif'
              : 'bin';
  return `kyc-document-${document.id}.${ext}`;
}
