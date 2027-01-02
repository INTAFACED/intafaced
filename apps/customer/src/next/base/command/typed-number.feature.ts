import type { Feature } from '../../feature';

export default {
  name: 'One or a thousand',
  called: ['1.000', 'thousands', 'decimal comma', 'which amount do you mean'],
  for: 'Reads 1.000,50 and 1,000.50 alike, and asks with two buttons where a number can mean one or a thousand.',
  never: [
    'An amount with two readings is asked, never chosen for the person.',
    'While the question stands, the field holds no amount.',
    'A price is the reading near the market.',
  ],
  note: 'Every field reads through `fieldReads`; a new one takes `useAmount`. Pay, shop and till in Spanish read 1.000 as a thousand and say it in words.',
  reads: ['price'],
  changes: ['ticket'],
  on: { desktop: 'apps/customer/src/next/ui/desk/look/Field.tsx', phone: 'apps/customer/src/next/ui/phone/forms.tsx#Amount' },
  code: [
    'apps/customer/src/next/base/command/field-number.ts#fieldReads',
    'apps/customer/src/next/ui/columns/which-number.tsx#WhichNumber',
    'apps/customer/src/next/ui/columns/which-number.tsx#useAmount',
  ],
  decides: ['fieldReads'],
  marks: ['WhichNumber', 'unsureIn'],
  proof: ['apps/customer/src/next/ui/one-or-a-thousand.test.tsx', 'apps/customer/src/next/ui/amount-fields.test.tsx'],
} satisfies Feature;
