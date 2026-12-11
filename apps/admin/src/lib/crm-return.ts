const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLACEHOLDER = 'https://console.invalid';

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const isEnquiryId = isUuid;

function safeCrmPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, PLACEHOLDER);
  } catch {
    return null;
  }
  if (url.origin !== PLACEHOLDER) return null;
  if (url.pathname !== '/crm' && !url.pathname.startsWith('/crm/')) return null;
  if (/%2f|%5c/i.test(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}

const enquiryPath = (enquiryId: string | null | undefined): string => (isEnquiryId(enquiryId) ? `/crm?enquiry=${enquiryId}` : '/crm');

export const signInHref = (enquiryId?: string | null): string => `/login?next=${encodeURIComponent(enquiryPath(enquiryId))}`;

export function enquiryIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('enquiry');
  return isEnquiryId(value) ? value : null;
}

export function signInReturnTarget(search: string, keptEnquiryId: string | null): string {
  const requested = safeCrmPath(new URLSearchParams(search).get('next'));
  return requested && requested !== '/crm' ? requested : enquiryPath(keptEnquiryId);
}
