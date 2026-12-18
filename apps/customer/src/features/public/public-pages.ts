export function partnerEnquiryHref(configured: string | undefined): string | null {
  const value = (configured ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password) return null;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return `${url.origin}/partner`;
  } catch {
    return null;
  }
}
