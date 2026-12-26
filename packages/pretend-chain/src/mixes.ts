import { Dice } from './dice.js';
import type { NodeOptions } from './node.js';
import type { ProviderOptions } from './provider.js';

type Mix = Omit<ProviderOptions, 'seed' | 'again'>;

/** One node, always right. */
export const CALM: Mix = { nodes: [{ name: 'fine', kind: 'fine' }] };

/** A usual day behind a public address: some nodes a block or two late, now and then no answer. */
export const ORDINARY: Mix = {
  nodes: [
    { name: 'fine', kind: 'fine', weight: 6 },
    { name: 'one-late', kind: 'behind', blocks: 1, weight: 2 },
    { name: 'three-late', kind: 'behind', blocks: 3, weight: 1, range: 'refuses' },
  ],
  faults: { error: 0.01, dropped: 0.005, null: 0.01 },
  spells: { chance: 0.2, seconds: 60 },
};

/** All that has gone wrong somewhere, much more often than it really does. No money may be lost or paid twice even here. */
export const RARE: Mix = {
  nodes: [
    { name: 'fine', kind: 'fine', weight: 5 },
    { name: 'late', kind: 'behind', blocks: 2, weight: 2 },
    { name: 'still', kind: 'still', weight: 1 },
    { name: 'left', kind: 'left', weight: 1 },
    { name: 'no-logs-yet', kind: 'fine', logsBehind: 3, weight: 1 },
    { name: 'loses-logs', kind: 'fine', loses: 0.3, weight: 1 },
  ],
  faults: { error: 0.02, cut: 0.005, dropped: 0.01, lost: 0.02, null: 0.03, noLogs: 0.03, halfLogs: 0.02 },
  spells: { chance: 0.4, seconds: 60 },
};

/** Another mix for each seed, so that a few hundred random runs meet every kind of bad node alone and with the others. */
export function anyMix(seed: number | string): Mix {
  const dice = new Dice(`mix ${seed}`);
  const bad: readonly NodeOptions[] = [
    { name: 'late', kind: 'behind', blocks: dice.one([1, 2, 5, 30, 500]) },
    { name: 'far-behind', kind: 'behind', seconds: dice.whole(30, 1_500), range: dice.chance(0.5) ? 'refuses' : 'silent' },
    { name: 'still', kind: 'still', seconds: dice.one([0, 0, 10, 900, 3_600, 86_400]) },
    { name: 'left', kind: 'left', remembersReplaced: true },
    { name: 'left-and-sure', kind: 'left', callsOwnFinal: true },
    { name: 'no-logs-yet', kind: 'fine', logsBehind: dice.whole(1, 5) },
    { name: 'loses-logs', kind: 'fine', loses: 0.3 },
    { name: 'forgets', kind: 'fine', keepsState: dice.whole(2, 100) },
    { name: 'remembers', kind: 'fine', remembersReplaced: true },
  ];
  const some = (p: number, most: number): number => (dice.chance(p) ? dice.next() * most : 0);
  return {
    nodes: [{ name: 'fine', kind: 'fine', weight: dice.whole(1, 8) }, ...bad.filter(() => dice.chance(0.3))],
    faults: {
      error: some(0.4, 0.05),
      cut: some(0.2, 0.02),
      dropped: some(0.2, 0.02),
      lost: some(0.3, 0.05),
      null: some(0.3, 0.1),
      noLogs: some(0.3, 0.1),
      halfLogs: some(0.3, 0.1),
    },
    ...(dice.chance(0.5) ? { spells: { chance: 0.5, seconds: dice.whole(5, 300) } } : {}),
  };
}
