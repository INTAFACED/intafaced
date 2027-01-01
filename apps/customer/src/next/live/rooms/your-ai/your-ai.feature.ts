import type { Feature } from '../../../feature';

export default {
  name: 'Your AI',
  called: ['assistant', 'ai', 'mcp', 'connect an ai', 'connect my ai', 'ai budget'],
  for: 'Connects the person’s own AI, which may test an idea and prepare a run or a payment for them.',
  never: [
    'It never signs and never gets a key: what it prepares waits for the person’s yes.',
    'What the person approves is what it proposed, digit for digit.',
    'What wasn’t shared is unknown to it, never “safe”.',
  ],
  rooms: ['my/ai'],
  reads: ['account', 'permission', 'spendable'],
  changes: ['permission', 'transfer', 'message'],
  on: { desktop: 'apps/customer/src/next/ui/rooms/your-ai/laptop.tsx', phone: 'apps/customer/src/next/ui/rooms/your-ai/phone.tsx' },
  code: [
    'services/svc-identity/src/agents/assistant-receipt.ts#readReceipt',
    'apps/customer/src/next/live/rooms/your-ai/index.ts',
    'apps/customer/src/next/ui/rooms/your-ai/room.tsx#useRoom',
    'apps/customer/src/next/ui/rooms/pay/prepared.ts#usePrepared',
    'apps/customer/src/next/ui/rooms/your-ai/ask.tsx#AsksToRun',
    'apps/customer/src/next/ui/rooms/your-ai/connect.tsx#Connect',
    'apps/customer/src/next/plug/rooms/ai.ts',
    'services/svc-identity/src/agents/assistant-router.ts',
  ],
  proof: [
    'apps/customer/src/next/ui/rooms/your-ai/your-ai.test.ts',
    'services/svc-identity/src/agents/assistant-receipt.test.ts',
    'apps/customer/src/next/ui/rooms/your-ai/room.test.tsx',
    'services/svc-identity/src/agents/assistant-terms.test.ts',
    'services/svc-identity/src/agents/assistant-results.test.ts',
  ],
} satisfies Feature;
