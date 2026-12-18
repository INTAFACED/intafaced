import { DROPS, FLAG_REGISTRY, type Drop, type FlagDef } from '@intafaced/config';

export const DROP_LABELS: Readonly<Record<Drop, string>> = {
  '0': 'Tease',
  I: 'Blueprint',
  II: 'Lobby preview',
  III: 'Soft launch',
  IV: 'Public drop',
  V: 'Seasons',
};

export function dropLabel(drop: Drop): string {
  return `${drop} · ${DROP_LABELS[drop]}`;
}

export function flagsTurnedOnAt(drop: Drop): FlagDef[] {
  return FLAG_REGISTRY.filter((f) => f.drop === drop);
}

export function offClockFlags(): FlagDef[] {
  return FLAG_REGISTRY.filter((f) => f.drop === null);
}

export function isDrop(value: string): value is Drop {
  return (DROPS as readonly string[]).includes(value);
}
