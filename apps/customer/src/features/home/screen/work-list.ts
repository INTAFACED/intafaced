import {
  ownsAll,
  WORK_ITEM_SOURCES,
  WORK_LIST_CAP_UNSET,
  workItemsOutputSchema,
  type HomeConfig,
  type WorkItem,
  type WorkItemKind,
  type WorkItemSource,
} from '@intafaced/contracts/home-work-items';
import { classifyRefusal } from '../../../data/refusal-codes';

export const WORK_SOURCES: readonly WorkItemSource[] = [...new Set(Object.values(WORK_ITEM_SOURCES))];

export type SourceRead =
  | { state: 'loading' }
  | { state: 'ready'; items: readonly WorkItem[] }
  | { state: 'unwired' }
  | { state: 'failed'; code?: string; status?: number };

export type ConfigRead =
  { state: 'loading' } | { state: 'ready'; config: HomeConfig } | { state: 'unwired' } | { state: 'failed'; code?: string };

export type WorkList =
  | { state: 'loading' }
  | { state: 'refused'; code: string }
  | {
      state: 'ready';
      items: WorkItem[];
      more: number;
      ordered: boolean;
      missing: { source: WorkItemSource; state: 'unwired' | 'failed'; code?: string }[];
    };

export const HOME_CONFIG_UNWIRED = 'home.config_unwired' as const;
export const HOME_CONFIG_FAILED = 'home.config_failed' as const;

export const WORK_ITEMS_INVALID = 'home.work_items_invalid' as const;

export function sourceAnswer(source: WorkItemSource, answer: unknown): SourceRead {
  const parsed = workItemsOutputSchema.safeParse(answer);
  if (!parsed.success || !ownsAll(source, parsed.data)) return { state: 'failed', code: WORK_ITEMS_INVALID };
  return { state: 'ready', items: parsed.data.items };
}

export function workList(config: ConfigRead, sources: Readonly<Record<WorkItemSource, SourceRead>>): WorkList {
  if (config.state === 'loading') return { state: 'loading' };
  if (config.state === 'unwired') return { state: 'refused', code: HOME_CONFIG_UNWIRED };
  if (config.state === 'failed') return { state: 'refused', code: config.code ?? HOME_CONFIG_FAILED };
  const { workListCap: cap, workListOrder: order } = config.config;
  if (cap === null) return { state: 'refused', code: WORK_LIST_CAP_UNSET };

  const merged: WorkItem[] = [];
  const missing: Extract<WorkList, { state: 'ready' }>['missing'] = [];
  if (WORK_SOURCES.some((source) => sources[source].state === 'loading')) return { state: 'loading' };
  for (const source of WORK_SOURCES) {
    const read = sources[source];
    if (read.state === 'ready') merged.push(...read.items);
    else if (read.state === 'failed' && read.status === 403 && classifyRefusal(read.code) === 'verify') continue;
    else if (read.state === 'failed') missing.push({ source, state: 'failed', code: read.code });
    else if (read.state === 'unwired') missing.push({ source, state: 'unwired' });
  }

  const rank = (kind: WorkItemKind) => {
    const at = order?.indexOf(kind) ?? -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const sorted = order
    ? merged.map((item, at) => ({ item, at })).sort((a, b) => rank(a.item.kind) - rank(b.item.kind) || a.at - b.at)
    : null;
  const all = sorted ? sorted.map((entry) => entry.item) : merged;
  return { state: 'ready', items: all.slice(0, cap), more: Math.max(0, all.length - cap), ordered: order !== null, missing };
}

export type NeedsYouShown = { settled: boolean; noticeKeys: ReadonlySet<string> };
const NEW_DEVICE_PREFIX = 'new_device:';
const NEW_DEVICE_NOTICE_KIND = 'identity.security.new_device';

export function needsYouShown(list: WorkList): NeedsYouShown {
  if (list.state !== 'ready') return { settled: list.state !== 'loading', noticeKeys: new Set() };
  const keys = list.items.filter((item) => item.kind === 'new_device').map((item) => item.id.slice(NEW_DEVICE_PREFIX.length));
  return { settled: true, noticeKeys: new Set(keys) };
}

export function shownInNeedsYou(notice: { kind: string; params: Readonly<Record<string, unknown>> }, shown: NeedsYouShown | null): boolean {
  const key = notice.params.noticeKey;
  return shown !== null && notice.kind === NEW_DEVICE_NOTICE_KIND && typeof key === 'string' && shown.noticeKeys.has(key);
}

export function rowsShown(items: readonly WorkItem[]): WorkItem[] {
  const first = items.findIndex((item) => item.kind === 'new_device');
  return items.filter((item, at) => item.kind !== 'new_device' || at === first);
}

export function ratioPercent(ratio: string): string {
  const [whole = '0', frac = ''] = ratio.split('.');
  const digits = `${whole}${frac.padEnd(2, '0')}`;
  const point = whole.length + 2;
  const head = digits.slice(0, point).replace(/^0+(?=\d)/, '');
  const tail = digits.slice(point).replace(/0+$/, '');
  return `${head}${tail ? `.${tail}` : ''}%`;
}
