import { defineProcedure, NO_INPUT } from './procedure.js';
import { officialChannelsAnswerSchema } from './support-official-channels.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_OFFICIAL_CHANNELS = defineProcedure({
  ...base,
  name: 'support.officialChannels',
  kind: 'query',
  path: 'officialChannels',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: officialChannelsAnswerSchema,
  samples: [{ verdict: 'accept' }],
});
