import { z } from 'zod';
import { PREVIEW_REFUSAL_CODE, previewRefusal } from '@intafaced/contracts/preview-refusal';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { previewActInputSchema } from '@intafaced/contracts/quant-call-schemas';
import { QUANT_PREVIEW_ACT } from '@intafaced/contracts/quant-preview-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { quantRefusal } from '../routes/core.js';

const PREVIEW_ACTIONS = {
  editor: {
    compile: 'quant.strategy_compiler',
    debug: 'quant.strategy_runtime',
    step: 'quant.strategy_runtime',
    profile: 'quant.strategy_runtime',
  },
  tester: {
    start: 'quant.tick_engine',
  },
  optimise: {
    start: 'quant.optimiser',
    stop: 'quant.optimiser',
    resume: 'quant.optimiser',
    export: 'quant.optimiser',
  },
} as const satisfies Record<string, Record<string, string>>;

export type PreviewRoom = keyof typeof PREVIEW_ACTIONS;

export type PreviewActInput = z.infer<typeof previewActInputSchema>;

function previewEngineOf(input: PreviewActInput): string {
  return (PREVIEW_ACTIONS[input.room] as Record<string, string>)[input.action]!;
}

function refusePreviewAct(input: PreviewActInput): never {
  const refusal = previewRefusal(previewEngineOf(input), input.action);
  throw new TRPCError({
    code: 'PRECONDITION_FAILED',
    message: `${PREVIEW_REFUSAL_CODE} — ${refusal.engine}:${refusal.action}`,
    cause: Object.assign(new Error(refusal.label), refusal),
  });
}

export function createPreviewRouter() {
  return router({
    act: mountRecord(QUANT_PREVIEW_ACT, ({ input }): never => refusePreviewAct(input), quantRefusal),
  });
}
