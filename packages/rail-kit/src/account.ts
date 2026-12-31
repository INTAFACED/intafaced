/** Syntax is a hint only. A bank directory must match the account before it can be saved. */
export function bankAccount(value: string) {
  if (value.length > 80 || /\p{C}/u.test(value)) return null;
  const compact = value.toUpperCase().trim().replace(/[ -]/g, '');
  if (/^DE\d{20}$/.test(compact)) {
    let remainder = 0;
    for (const n of compact.slice(4) + '1314' + compact.slice(2, 4)) remainder = (remainder * 10 + Number(n)) % 97;
    return remainder === 1 ? { country: 'DE' as const, bank: '', account: compact } : null;
  }
  const m = /^(GB|UK|US|ID)[: ]?([\d -]+)[ /:]([\d -]+)$/i.exec(value.trim());
  if (!m) return null;
  const bank = m[2]?.replace(/[ -]/g, '') ?? '',
    account = m[3]?.replace(/[ -]/g, '') ?? '';
  switch (m[1]?.toUpperCase()) {
    case 'GB':
    case 'UK':
      return bank.length === 6 && account.length === 8 ? { country: 'GB' as const, bank, account } : null;
    case 'US':
      return bank.length === 9 && account.length >= 4 && account.length <= 17 ? { country: 'US' as const, bank, account } : null;
    case 'ID':
      return bank.length === 3 && account.length >= 6 && account.length <= 16 ? { country: 'ID' as const, bank, account } : null;
    default:
      return null;
  }
}
