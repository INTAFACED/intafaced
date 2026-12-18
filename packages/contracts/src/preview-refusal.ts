import { z } from 'zod';

export const PREVIEW_REFUSAL_CODE = 'preview.engine_not_built' as const;

export const PREVIEW_LABEL = 'Preview · sample data' as const;

export const previewEngineIdSchema = z
  .string()
  .max(80)
  .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_.]*$/, 'engine ids are <module>.<engine> in lower-case snake case');

export const previewRefusalSchema = z
  .object({
    kind: z.literal('preview'),
    code: z.literal(PREVIEW_REFUSAL_CODE),
    engine: previewEngineIdSchema,
    action: z
      .string()
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/, 'actions are lower-case snake case'),
    label: z.literal(PREVIEW_LABEL),
  })
  .strict();
export type PreviewRefusal = z.infer<typeof previewRefusalSchema>;

export function previewRefusal(engine: string, action: string): PreviewRefusal {
  return previewRefusalSchema.parse({ kind: 'preview', code: PREVIEW_REFUSAL_CODE, engine, action, label: PREVIEW_LABEL });
}

export function isPreviewRefusal(value: unknown): value is PreviewRefusal {
  return previewRefusalSchema.safeParse(value).success;
}
