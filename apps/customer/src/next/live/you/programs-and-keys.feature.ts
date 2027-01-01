import type { Feature } from '../../feature';

export default {
  name: 'Programs and keys',
  called: ['api key', 'api', 'developers', 'agent key', 'programs'],
  for: 'Shows the keys a program uses for this person, and ends one or all of them.',
  never: ['A key does only what was ticked and never more than its owner.', 'Ending one stops it everywhere, also calls under way.'],
  note: 'No screen makes or replaces a key. “Your AI” makes its own when it is connected. The services can still do both.',
  reads: ['account', 'permission'],
  changes: ['permission'],
  rooms: ['agents', 'developers'],
  does: ['person:end key', 'person:end all keys'],
  on: { desktop: 'apps/customer/src/next/ui/you/parts.tsx#Keys', phone: 'apps/customer/src/next/ui/you/parts.tsx#Keys' },
  code: [
    'apps/customer/src/next/plug/person.ts',
    'apps/customer/src/next/live/you/orders.ts',
    'services/svc-identity/src/auth/developer-keys.ts',
    'services/svc-edge/src/agent-key-hold.ts',
  ],
  proof: [
    'services/svc-identity/src/auth/developer-keys.test.ts',
    'services/svc-edge/src/agent-key-hold.test.ts',
    'services/svc-edge/src/api-key-revoked.test.ts',
    'apps/customer/tests/real-app/next-key.pw.mjs',
  ],
} satisfies Feature;
