/** What the link to a payment said behind its #, where no server sees it, until that payment is reviewed. Only the code goes on from there. */
const said = new Map<string, string>();
export const rememberLink = (code: string, hash: string): void => void (hash === '' ? said.delete(code) : said.set(code, hash));
export const scannedWith = (code: string): string => said.get(code) ?? '';

/**
 * A shop's sale opened by its address, as by a phone that was held to the till, or a payment that somebody goes on with from its link into the app. It is
 * heard before anything is drawn, because the app then writes its own address without the #. Whoever signs in first still has it in the address they
 * come back to. A cashier's own link says it too: whom the codes pay that they show.
 */
export function catchTillLink(href: string): void {
  const [, behind = href] = /[?&]redirect=([^&#]*)/.exec(href) ?? [];
  let to = behind;
  try {
    to = decodeURIComponent(behind);
  } catch {
    // An address that nobody can read names no sale.
  }
  const [, code, hash] = /\/my\/(?:till\/(?:pay\/|work-)|get-paid\/buy-)([A-Za-z0-9_-]{12,40})(#to=.*)$/.exec(to) ?? [];
  if (code !== undefined && hash !== undefined) rememberLink(code, hash);
}
