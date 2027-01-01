import type { Feature } from '../../feature';

export default {
  name: 'Programs and keys',
  called: ['api key', 'api', 'developers', 'agent key', 'agents', 'programs'],
  for: 'Gives a program its own key or agent, with limits, and stops it.',
  never: [
    'A key does only what was ticked and never more than its owner.',
    'It is shown once.',
    'Stopping one stops it everywhere, also calls under way.',
  ],
  reads: ['account', 'permission'],
  changes: ['permission'],
  rooms: ['agents', 'developers'],
  does: [
    'person:make key',
    'person:replace key',
    'person:end key',
    'person:end all keys',
    'rest:make agent',
    'rest:change limits',
    'rest:stop agent',
    'rest:start agent',
    'rest:end agent',
    'rest:answer agent',
  ],
  on: { desktop: 'apps/customer/src/next/ui/you/parts.tsx#Keys', phone: 'apps/customer/src/next/ui/you/parts.tsx#Keys' },
  code: [
    'apps/customer/src/next/plug/rest.ts',
    'apps/customer/src/next/live/rest/index.ts',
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
