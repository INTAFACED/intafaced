import type { Feature } from '../../feature';

export default {
  name: 'Programs and keys',
  called: ['api key', 'api', 'developers', 'agent key', 'programs'],
  for: 'Makes a key with which a program reads this person’s trades, shows their keys, and ends one or all.',
  never: [
    'A key does only what was ticked and never more than its owner.',
    'Ending one stops it everywhere, also calls under way.',
    'A key is shown once and the app keeps it nowhere.',
  ],
  note: 'The screen makes only keys that read, for 90 days, with the passkey. “Your AI” makes its own. The services can also make keys that trade.',
  reads: ['account', 'permission'],
  changes: ['permission'],
  rooms: ['agents', 'developers'],
  does: ['person:make key', 'person:end key', 'person:end all keys'],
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
