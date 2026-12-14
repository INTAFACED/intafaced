import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decimal } from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const OPTIONS_VOLUME_SOURCE_UNSET = 'trade.options_volume_source_unset' as const;
export const OPTIONS_VOLUME_UNAVAILABLE = 'trade.options_volume_unavailable' as const;

const source = z.object({ name: z.string().min(1), url: z.string().url() }).strict();

export const optionsVolumeAnswer = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('known'),
      asset: z.string().min(1),
      volume: decimal,
      readAt: z.string().datetime({ offset: true }),
      source,
    })
    .strict(),
  z.object({ status: z.literal('none'), asset: z.string().min(1), readAt: z.string().datetime({ offset: true }), source }).strict(),
]);

export const TRADE_OPTIONS_DAY_VOLUME = defineProcedure({
  ...base,
  name: 'trade.facts.optionsVolume',
  kind: 'query',
  path: 'facts.optionsVolume',
  access: { caller: 'public' },
  refusals: {
    [OPTIONS_VOLUME_SOURCE_UNSET]: 'PRECONDITION_FAILED',
    [OPTIONS_VOLUME_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  },
  input: z.object({ asset: z.string().trim().min(1).max(32) }).strict(),
  output: optionsVolumeAnswer,
  samples: [
    { verdict: 'accept', input: { asset: 'BTC' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});
