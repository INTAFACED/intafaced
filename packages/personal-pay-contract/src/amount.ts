/**
 * WHAT A PERSON TYPES AS AN AMOUNT. `1.250` is 1250 in half of the world and 1.25 in the other, and nobody can see from the text which one is
 * meant. So whatever can be read in two ways is refused, and never guessed. Every screen on which amounts are typed uses this one.
 *
 * It is not a rule for the calls: a program that writes `1.250` knows what it means, and would fail now and then without a reason it can see.
 *
 * No imports, because pages use this as well.
 */
export function readTypedAmount(typed: string): { readonly amount: string } | { readonly problem: string } {
  const text = typed.trim();
  // One to three digits, not beginning with a zero, a point or a comma, and exactly three digits.
  const [, whole, part] = /^([1-9]\d{0,2})[.,](\d{3})$/.exec(text) ?? [];
  if (whole !== undefined && part !== undefined) return { problem: both(whole, part) };
  if (/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(text)) return /[1-9]/.test(text) ? { amount: text } : { problem: 'The amount is zero.' };
  if (text === '') return { problem: 'There is no amount.' };
  if (/^\d+\.\d{7,}$/.test(text))
    return { problem: 'USDC has at most 6 decimals. Write this amount with 6 or fewer: we do not round it for you.' };
  const [, point, decimals] = /^(0|[1-9]\d{0,11}),(\d{1,2}|\d{4,6})$/.exec(text) ?? [];
  if (point !== undefined) return { problem: `Write ${point}.${decimals}, with a point.` };
  if (/\d[,\s]\d/.test(text)) return { problem: 'Write the amount with a point and without thousands separators, like 1250.50.' };
  return { problem: 'This is not an amount. Write a plain number, like 1250.50.' };
}

function both(whole: string, part: string): string {
  const big = whole + part;
  const small = `${whole}.${part}`.replace(/\.?0+$/, '');
  // 1.125 has three decimals of its own. A fourth one says that they are decimals.
  return `This can be ${big} or ${small}. Write ${big}, or ${/\.\d{3}$/.test(small) ? `${small}0` : small}.`;
}
