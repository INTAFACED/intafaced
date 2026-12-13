import { ACTIVITY_KINDS, type ActivityKind } from './deps';

const KNOWN_EFFECTS = ['income', 'disposal', 'neutral'] as const;
export type KnownEffect = (typeof KNOWN_EFFECTS)[number];

export interface EffectGroup {
  readonly effect: string;
  readonly kinds: readonly string[];
}

export function groupKindsByEffect(effects: Readonly<Record<string, string>>): { groups: EffectGroup[]; unset: ActivityKind[] } {
  const byEffect = new Map<string, string[]>();
  for (const [kind, effect] of Object.entries(effects)) {
    const words = effect.trim();
    if (!words) continue;
    byEffect.set(words, [...(byEffect.get(words) ?? []), kind]);
  }
  const known: string[] = [...KNOWN_EFFECTS];
  const order = [...known.filter((e) => byEffect.has(e)), ...[...byEffect.keys()].filter((e) => !known.includes(e)).sort()];
  return {
    groups: order.map((effect) => ({ effect, kinds: byEffect.get(effect) ?? [] })),
    unset: ACTIVITY_KINDS.filter((kind) => !effects[kind]?.trim()),
  };
}
