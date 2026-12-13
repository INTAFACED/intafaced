import { z } from 'zod';
import type { HomeConfig } from '@intafaced/contracts';
import { homeConfigOutputSchema } from '@intafaced/contracts/home-work-items';
import { router } from '@intafaced/contracts/trpc';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';

const blank = (value: string | undefined): boolean => value === undefined || value.trim() === '';

const field = homeConfigOutputSchema.shape;

const count = (inner: z.ZodType<number, number>) =>
  z.string().trim().regex(/^\d+$/, 'a whole number written in digits').transform(Number).pipe(inner);

const orderSchema = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((kind) => kind.trim())
      .filter(Boolean),
  )
  .pipe(field.workListOrder.unwrap());

export interface HomeConfigEnv {
  OPS_HOME_WORK_LIST_CAP?: string;
  OPS_HOME_WORK_LIST_ORDER?: string;
  OPS_HOME_SEARCH_RESULT_CAP?: string;
  OPS_HOME_NOTICE_STRIP_LIMIT?: string;
  OPS_HOME_RECENT_ACTIVITY_LIMIT?: string;
}

export function homeConfigFromEnv(env: HomeConfigEnv): HomeConfig {
  const parse = <T>(name: keyof HomeConfigEnv, schema: z.ZodType<T>): T | null => {
    const raw = env[name];
    if (blank(raw)) return null;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new Error(`${name} is not a valid owner value: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    return parsed.data;
  };
  return homeConfigOutputSchema.parse({
    workListCap: parse('OPS_HOME_WORK_LIST_CAP', count(field.workListCap.unwrap())),
    workListOrder: parse('OPS_HOME_WORK_LIST_ORDER', orderSchema),
    searchResultCap: parse('OPS_HOME_SEARCH_RESULT_CAP', count(field.searchResultCap.unwrap())),
    noticeStripLimit: parse('OPS_HOME_NOTICE_STRIP_LIMIT', count(field.noticeStripLimit.removeDefault().unwrap())),
    recentActivityLimit: parse('OPS_HOME_RECENT_ACTIVITY_LIMIT', count(field.recentActivityLimit.removeDefault().unwrap())),
    revision: 0,
  });
}

export function createHomeConfigRouter(config: HomeConfig) {
  return router({
    config: mountRecord(
      OPS_HOME_CONFIG,
      () => config,
      () => undefined,
    ),
  });
}
