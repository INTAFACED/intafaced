import { describe, expect, it } from 'vitest';
import type { BlueprintProfile } from '@intafaced/contracts';
import {
  AXIS_WEIGHTS,
  CREW_AXES,
  EMPTY_CREW_SCORE,
  SCORE_SCALE,
  chooseCrew,
  complementarity,
  isFull,
  missingRoles,
  newCrewId,
  rankCrews,
  type CrewCandidate,
  type MatchableProfile,
} from './crew-matching.js';
import { deriveProfile } from '../engine/mock-engine.js';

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

const NEAR_TWIN: MatchableProfile = { ...ANALYST, crewRole: 'scout' };

function crew(id: string, members: readonly MatchableProfile[], capacity = 6): CrewCandidate {
  return { crewId: id, capacity, members, occupied: members.length };
}

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('complementarity scoring', () => {
  it('weights crewRole above the rhythm and learning axes', () => {
    const differsOnRole = complementarity(ANALYST, [{ ...ANALYST, crewRole: 'builder' }]);
    const differsOnRhythm = complementarity(ANALYST, [{ ...ANALYST, energyRhythm: 'surge' }]);

    expect(differsOnRole).toBeGreaterThan(differsOnRhythm);
    expect(AXIS_WEIGHTS.crewRole).toBeGreaterThan(AXIS_WEIGHTS.energyRhythm);
  });

  it('is monotonic — replacing a clone with a stranger never lowers the score', () => {
    let previous = complementarity(ANALYST, [ANALYST, ANALYST, ANALYST, ANALYST]);
    for (let swapped = 1; swapped <= 4; swapped++) {
      const members = [...Array(4 - swapped).fill(ANALYST), ...Array(swapped).fill(OPPOSITE)] as MatchableProfile[];
      const score = complementarity(ANALYST, members);
      expect(score).toBeGreaterThan(previous);
      previous = score;
    }
    expect(previous).toBe(SCORE_SCALE);
  });

  it('ignores member order', () => {
    const members = [ANALYST, OPPOSITE, NEAR_TWIN];
    const forwards = complementarity(ANALYST, members);
    const backwards = complementarity(ANALYST, [...members].reverse());
    const shuffled = complementarity(ANALYST, [members[1]!, members[2]!, members[0]!]);

    expect(forwards).toBe(backwards);
    expect(forwards).toBe(shuffled);
  });
});

describe('ranking is deterministic', () => {
  const candidates = [
    crew(uuid(3), [ANALYST, ANALYST]),
    crew(uuid(1), [OPPOSITE]),
    crew(uuid(2), [NEAR_TWIN, OPPOSITE]),
    crew(uuid(4), []),
  ];

  it('is a function of the candidate SET, not of the order it arrived in', () => {
    // External: Postgres does not promise row order without an ORDER BY, and even with
    // one a future query change could reorder these. The placement must not.
    const baseline = rankCrews(ANALYST, candidates);

    const permutations = [
      [...candidates].reverse(),
      [candidates[2]!, candidates[0]!, candidates[3]!, candidates[1]!],
      [candidates[1]!, candidates[3]!, candidates[2]!, candidates[0]!],
    ];

    for (const permutation of permutations) {
      expect(rankCrews(ANALYST, permutation)).toEqual(baseline);
    }
  });

  it('breaks ties on crew id so equal-scoring crews have a stable winner', () => {
    const tied = [crew(uuid(9), [OPPOSITE]), crew(uuid(7), [OPPOSITE]), crew(uuid(8), [OPPOSITE])];
    const ranked = rankCrews(ANALYST, tied);

    expect(ranked.map((r) => r.score)).toEqual([SCORE_SCALE, SCORE_SCALE, SCORE_SCALE]);
    expect(ranked.map((r) => r.crewId)).toEqual([uuid(7), uuid(8), uuid(9)]);
  });

  it('prefers the fuller crew when complementarity is equal', () => {
    const small = crew(uuid(5), [OPPOSITE]);
    const larger = crew(uuid(6), [OPPOSITE, OPPOSITE, OPPOSITE]);

    expect(complementarity(ANALYST, small.members)).toBe(complementarity(ANALYST, larger.members));
    expect(chooseCrew(ANALYST, [small, larger])?.crewId).toBe(uuid(6));
    expect(chooseCrew(ANALYST, [larger, small])?.crewId).toBe(uuid(6));
  });
});

describe('complementary crews beat identical ones', () => {
  it('places a candidate with the crew that shares least', () => {
    const clones = crew(uuid(1), [ANALYST, ANALYST, ANALYST]);
    const strangers = crew(uuid(2), [OPPOSITE, OPPOSITE, OPPOSITE]);

    expect(chooseCrew(ANALYST, [clones, strangers])?.crewId).toBe(uuid(2));
    expect(chooseCrew(ANALYST, [strangers, clones])?.crewId).toBe(uuid(2));
  });

  it('prefers a brand-new crew over a crew of clones', () => {
    const clones = crew(uuid(1), [ANALYST, ANALYST, ANALYST]);
    const empty = crew(uuid(2), []);

    expect(chooseCrew(ANALYST, [clones, empty])?.crewId).toBe(uuid(2));
  });

  it('prefers a genuinely complementary crew over a brand-new one', () => {
    const strangers = crew(uuid(1), [OPPOSITE, OPPOSITE]);
    const empty = crew(uuid(2), []);

    expect(chooseCrew(ANALYST, [strangers, empty])?.crewId).toBe(uuid(1));
  });

  it('returns null rather than placing someone in the only crew when it is a clone crew', () => {
    const clones = crew(uuid(1), [ANALYST, ANALYST, ANALYST]);
    expect(chooseCrew(ANALYST, [clones])).toBeNull();

    expect(chooseCrew(ANALYST, [clones], 0)?.crewId).toBe(uuid(1));
  });

  it('joins a crew that clears the threshold even when it is not perfect', () => {
    const partial = crew(uuid(1), [{ ...OPPOSITE, crewRole: ANALYST.crewRole }]);
    expect(complementarity(ANALYST, partial.members)).toBeGreaterThanOrEqual(EMPTY_CREW_SCORE);
    expect(chooseCrew(ANALYST, [partial])?.crewId).toBe(uuid(1));
  });

  it('prefers a crew missing the candidate role over one already holding it', () => {
    const hasAnchor = crew(uuid(1), [{ ...OPPOSITE, crewRole: 'anchor' }]);
    const needsAnchor = crew(uuid(2), [{ ...OPPOSITE, crewRole: 'catalyst' }]);

    expect(chooseCrew(ANALYST, [hasAnchor, needsAnchor])?.crewId).toBe(uuid(2));
    expect(missingRoles(needsAnchor.members)).toContain('anchor');
  });
});

describe('capacity', () => {
  it('excludes occupied seats without matchable profiles from open crews', () => {
    const partiallyScorable = { ...crew(uuid(1), [OPPOSITE], 2), occupied: 2 };
    const unscorable = { ...crew(uuid(2), [], 2), occupied: 2 };

    expect(isFull(partiallyScorable)).toBe(true);
    expect(isFull(unscorable)).toBe(true);
    expect(rankCrews(ANALYST, [partiallyScorable, unscorable])).toEqual([]);
    expect(chooseCrew(ANALYST, [partiallyScorable, unscorable])).toBeNull();
  });

  it('excludes full crews from the ranking entirely', () => {
    const full = crew(uuid(1), [OPPOSITE, OPPOSITE], 2);
    const open = crew(uuid(2), [ANALYST], 6);

    expect(isFull(full)).toBe(true);
    expect(complementarity(ANALYST, full.members)).toBe(SCORE_SCALE);
    expect(rankCrews(ANALYST, [full, open]).map((r) => r.crewId)).toEqual([uuid(2)]);
  });

  it('returns null when every crew is full, rather than overfilling one', () => {
    const full = [crew(uuid(1), [OPPOSITE], 1), crew(uuid(2), [ANALYST], 1)];
    expect(chooseCrew(ANALYST, full)).toBeNull();
  });
});

describe('derived identifiers are stable', () => {
  it('derives the same crew id for the same season and founder', () => {
    const founder = uuid(42);
    expect(newCrewId(1, founder)).toBe(newCrewId(1, founder));
  });

  it('derives different ids across seasons and across founders', () => {
    expect(newCrewId(1, uuid(42))).not.toBe(newCrewId(2, uuid(42)));
    expect(newCrewId(1, uuid(42))).not.toBe(newCrewId(1, uuid(43)));
  });
});

describe('engine profile → placement is reproducible', () => {
  const session = {
    requestId: 'ignored',
    locale: 'en',
    responses: [
      { key: 'q1', value: 'I decide fast and correct later' },
      { key: 'q2', value: 'Mornings' },
    ],
    birthData: { date: '1991-04-17', time: '06:20', place: 'Lisbon' },
  };

  it('places the derived profile in the same crew every run', () => {
    const profile = deriveProfile(session) as BlueprintProfile;
    const candidates = [
      crew(uuid(1), [ANALYST, NEAR_TWIN]),
      crew(uuid(2), [OPPOSITE]),
      crew(uuid(3), []),
      crew(uuid(4), [ANALYST, ANALYST, OPPOSITE]),
    ];

    const chosen = chooseCrew(profile, candidates);
    expect(chosen).not.toBeNull();

    for (let run = 0; run < 100; run++) {
      expect(chooseCrew(profile, candidates)?.crewId).toBe(chosen?.crewId);
      expect(chooseCrew(profile, [...candidates].reverse())?.crewId).toBe(chosen?.crewId);
    }
  });

  it('scores every axis the engine produces — no axis is silently ignored', () => {
    const base = deriveProfile(session) as BlueprintProfile;
    const alternatives: Record<string, string> = {
      crewRole: 'anchor',
      decisionStyle: 'analytical',
      riskTemperament: 'guarded',
      energyRhythm: 'dawn',
      learningMode: 'visual',
    };

    for (const axis of CREW_AXES) {
      const differentValue = Object.keys(alternatives).includes(axis)
        ? base[axis] === alternatives[axis]
          ? null
          : alternatives[axis]
        : null;
      if (!differentValue) continue;

      const variant = { ...base, [axis]: differentValue } as MatchableProfile;
      expect(complementarity(base, [variant])).toBeGreaterThan(0);
    }
  });
});
