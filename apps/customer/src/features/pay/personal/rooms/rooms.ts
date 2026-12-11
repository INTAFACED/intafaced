import { matchPath } from '../../../../app/path-match';

export type PersonalRoomId =
  | 'request'
  | 'scheduled'
  | 'contacts'
  | 'payment'
  | 'claim'
  | 'cases'
  | 'case'
  | 'limits'
  | 'fees'
  | 'preferences'
  | 'scan'
  | 'link'
  | 'invoice'
  | 'group'
  | 'pool';

export interface PersonalRoomDef {
  id: PersonalRoomId;
  pattern: string;
  slice: string;
}

export const personalRooms: readonly PersonalRoomDef[] = [
  { id: 'request', pattern: '/pay/request/:requestId', slice: 'PP-send-request-12' },
  { id: 'scheduled', pattern: '/pay/scheduled', slice: 'PP-send-request-06' },
  { id: 'contacts', pattern: '/pay/contacts', slice: 'PP-send-request-04' },
  { id: 'group', pattern: '/pay/contacts/groups/:groupId', slice: 'PP-send-request-15' },
  { id: 'pool', pattern: '/pay/contacts/pools/:poolId', slice: 'PP-send-request-15' },
  { id: 'payment', pattern: '/pay/history/:transferId', slice: 'PP-disputes-safety-22' },
  { id: 'claim', pattern: '/pay/claim/:token', slice: 'PP-send-request-08' },
  { id: 'cases', pattern: '/pay/cases', slice: 'PP-disputes-safety-22' },
  { id: 'case', pattern: '/pay/cases/:caseId', slice: 'PP-disputes-safety-22' },
  { id: 'limits', pattern: '/pay/send/limits', slice: 'PP-send-request-07' },
  { id: 'fees', pattern: '/pay/fees', slice: 'PP-send-request-07' },
  { id: 'preferences', pattern: '/pay/preferences', slice: 'PP-send-request-06' },
  { id: 'scan', pattern: '/pay/scan', slice: 'PP-send-request-11' },
  { id: 'link', pattern: '/pay/l/:linkId', slice: 'PP-send-request-12' },
  { id: 'invoice', pattern: '/pay/bills/invoices/:invoiceId', slice: 'PP-send-request-19' },
];

export interface PersonalRoomMatch {
  room: PersonalRoomDef;
  params: Record<string, string>;
}

export function personalRoomFor(path: string): PersonalRoomMatch | undefined {
  const clean = (path.split('?')[0] ?? '').replace(/\/+$/, '');
  for (const room of personalRooms) {
    const params = matchPath(room.pattern, clean);
    if (params) return { room, params };
  }
  return undefined;
}

export const requestRoomHref = (id: string): string => `/pay/request/${encodeURIComponent(id)}`;

export function decodedSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
