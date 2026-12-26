/** The list as it stands, to be corrected. What could not be read stays as it was written, and a doubtful amount is not made certain here. `edit`: what was changed in the rows. */
export function csvOf(p, edit) {
  const cell = (t) => (/[",;\t\r\n]/.test(t ?? '') ? `"${t.replace(/"/g, '""')}"` : (t ?? '')),
    about = new Map(p.problems.filter((x) => x.code.startsWith('amount_')).map((x) => [x.line, x.level]));
  const amount = (l) => {
    const own = edit?.cells.get(l.line)?.amount;
    if (own !== undefined) return own;
    if (about.get(l.line) === 'error') return l.amount;
    const [whole, part = ''] = l.amount.split('.');
    if (about.get(l.line) === 'warning') return `${whole}.${part}${'0'.repeat(Math.max(0, 3 - part.length))}`;
    return part.length === 3 ? `${l.amount}0` : l.amount;
  };
  const rows = ['name,address,reference,amount'];
  for (const l of p.lines) {
    if (edit?.out.has(l.line)) continue;
    while (rows.length < l.line - 1) rows.push('');
    const own = edit?.cells.get(l.line) ?? {};
    rows.push([own.name ?? l.name, own.address ?? l.address, own.reference ?? l.reference, amount(l)].map(cell).join(','));
  }
  return rows.join('\n');
}
