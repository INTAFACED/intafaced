import type { Feature } from '../../feature';

export default {
  name: 'Questions about the account',
  called: ['ask', 'why am i down', 'what if', 'fees this month', 'how far to liquidation', 'answer'],
  for: 'Answers a typed question with figures of the person’s own account.',
  never: ['Every figure is the one another screen shows.', 'What couldn’t be read is named, never answered as none.'],
  note: 'Raycast answers with the same code.',
  reads: ['position', 'protection', 'balance', 'result', 'price', 'rule', 'idea'],
  on: { desktop: 'apps/customer/src/next/ui/desk/Answer.tsx', phone: 'apps/customer/src/next/ui/phone/finds.tsx' },
  code: [
    'apps/customer/src/next/base/command/questions.ts',
    'apps/customer/src/next/base/command/account-question.ts',
    'apps/customer/src/next/live/rest/told.ts',
    'apps/customer/src/next/ui/desk/Answer.tsx',
    'apps/customer/src/next/ui/glass/asked.tsx',
  ],
  proof: [
    'apps/customer/src/next/base/command/whole.test.ts',
    'apps/customer/src/next/ui/desk/answer.test.tsx',
    'apps/customer/src/next/ui/glass/stage-told.test.ts',
  ],
} satisfies Feature;
