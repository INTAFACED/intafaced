const HEX_40 = /0x[0-9a-f]{40}(?![0-9a-f])/i;
const HEX_64 = /[0-9a-f]{64}/i;

/** What somebody has pasted who did not paste an address. They need to hear what it is, and not what a machine would like to have. */
export function notAnAddress(typed: string): string {
  const text = typed.trim();
  if (text === '') return 'Paste an address first.';
  if (/^https?:\/\/|^[\w.-]+\.\w+\//i.test(text)) {
    const [inside] = HEX_40.exec(text) ?? [];
    if (inside !== undefined) return `This is a link. Paste only the address in it: ${inside}`;
    return HEX_64.test(text)
      ? 'This is a link to a transaction. We need the address itself, which is 0x and 40 characters.'
      : 'This is a link, and there is no address in it.';
  }
  if (/^(0x)?[0-9a-f]{64}$/i.test(text)) return 'This is a transaction, not an address. An address is shorter: 0x and 40 characters.';
  if (/^[0-9a-f]{40}$/i.test(text)) return 'The 0x at the beginning is missing.';
  if (/^0x[0-9a-f]*$/i.test(text)) {
    const n = text.length - 2;
    return `After the 0x there ${n === 1 ? 'is 1 character' : `are ${n} characters`}. A whole address has 40.`;
  }
  if (/^0x/i.test(text)) return 'There is a character in it that no address has. After the 0x come digits and the letters a to f.';
  if (/^[\w-]+(\.[\w-]+)+$/.test(text)) return 'This is a name. Paste the address behind it, which begins with 0x.';
  // Bitcoin, Tron and Solana, by how theirs look.
  if (/^bc1[a-z0-9]{20,}$/i.test(text) || /^[1-9A-HJ-NP-Za-km-z]{26,44}$/.test(text))
    return 'This is an address of another network. One on Hyperliquid begins with 0x.';
  return 'This is not an address on Hyperliquid. One begins with 0x, and 40 digits and letters come after it.';
}
