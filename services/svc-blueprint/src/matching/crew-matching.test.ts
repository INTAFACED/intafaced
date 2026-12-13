import { describe, expect, it } from 'vitest';
import { chooseCrew, isFull, rankCrews, type CrewCandidate, type MatchableProfile } from './crew-matching.js';

const ANALYST: MatchableProfile = {
  crewRole: 'anchor',
  decisionStyle: 'analytical',
  riskTemperament: 'guarded',
  energyRhythm: 'dawn',
  learningMode: 'systematic',
};

const OPPOSITE: MatchableProfile = {
  crewRole: 'catalyst',
  decisionStyle: 'intuitive',
  riskTemperament: 'bold',
  energyRhythm: 'nocturnal',
  learningMode: 'visual',
};

function crew(id: string, members: readonly MatchableProfile[], capacity = 6): CrewCandidate {
  return { crewId: id, capacity, members, occupied: members.length };
}

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('capacity', () => {
  it('excludes occupied seats without matchable profiles from open crews', () => {
    const partiallyScorable = { ...crew(uuid(1), [OPPOSITE], 2), occupied: 2 };
    const unscorable = { ...crew(uuid(2), [], 2), occupied: 2 };

    expect(isFull(partiallyScorable)).toBe(true);
    expect(isFull(unscorable)).toBe(true);
    expect(rankCrews(ANALYST, [partiallyScorable, unscorable])).toEqual([]);
    expect(chooseCrew(ANALYST, [partiallyScorable, unscorable])).toBeNull();
  });
});
