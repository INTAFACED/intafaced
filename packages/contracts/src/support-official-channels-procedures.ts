import { defineProcedure } from './procedure.js';
import { officialChannelsAnswerSchema } from './support-official-channels.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc', refusals: {} } as const;

export const SUPPORT_OFFICIAL_CHANNELS = defineProcedure({
  ...base,
  name: 'support.officialChannels',
  kind: 'query',
  path: 'officialChannels',
  access: { caller: 'public' },
  output: officialChannelsAnswerSchema,
});
