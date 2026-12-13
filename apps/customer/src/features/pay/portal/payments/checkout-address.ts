export const PAY_CHECKOUT_PATH = '/api/pay/checkout';

export const checkoutAddressFor = (origin: string, token: string) => `${origin}${PAY_CHECKOUT_PATH}?token=${encodeURIComponent(token)}`;

const isWebAddress = (value: string) => /^https?:\/\//i.test(value);

export function addressOf(link: { checkoutUrl?: string | null; token?: string | null }): string | null {
  if (link.checkoutUrl && isWebAddress(link.checkoutUrl)) return link.checkoutUrl;
  if (link.checkoutUrl && link.checkoutUrl.startsWith('/')) return `${globalThis.location?.origin ?? ''}${link.checkoutUrl}`;
  if (link.token) return checkoutAddressFor(globalThis.location?.origin ?? '', link.token);
  return null;
}
