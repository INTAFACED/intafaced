import { type Drop } from '@intafaced/config';

const DROP_LABELS: Readonly<Record<Drop, string>> = {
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
