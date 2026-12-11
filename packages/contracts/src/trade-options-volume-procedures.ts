import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decimal } from './trade-call-schemas.js';

/**
 * svc-trade `facts.optionsVolume`: how many option contracts on one coin traded in the last 24 hours on an outside options
 * market, for the desk's asset panel (the Summary's volume, "Options 24h"). The market and the read time are named; a
 * coin it lists no options on answers `none`, never zero.
 */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const OPTIONS_VOLUME_SOURCE_UNSET = 'trade.options_volume_source_unset' as const;
export const OPTIONS_VOLUME_UNAVAILABLE = 'trade.options_volume_unavailable' as const;

const source = z.object({ name: z.string().min(1), url: z.string().url() }).strict();

export const optionsVolumeAnswer = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('known'),
      asset: z.string().min(1),
      /** Contracts traded in the last 24 hours, each on one coin, summed over every listed option on it. */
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
