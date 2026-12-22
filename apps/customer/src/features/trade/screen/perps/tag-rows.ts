export const TAG_PX = 18;
export const TAG_PITCH_PX = 24;
export const LAST_PX = 21;
export const CLOCK_PX = 16;
const BELOW_CLOCK_PX = 38;
const FAR_PX = 60;
const FAR_TO_PART_AGAIN_PX = 48;
const MANY_ROWS = 12;

export const RANK = { held: 0, stop: 1, liquidation: 2, entry: 3, target: 4, order: 5, line: 6 } as const;
export type Rank = (typeof RANK)[keyof typeof RANK];

export interface Level {
  id: string;
  y: number;
  rank: Rank;
  like: string;
}

export interface TagRow {
  levels: readonly Level[];
  y: number;
}

export interface TagColumn {
  top: number;
  bottom: number;
  last: { y: number; clock: boolean } | null;
  most?: number;
}

export interface PackedTags {
  rows: readonly TagRow[];
  rest: readonly Level[];
}

type Group = readonly Level[];
interface Half {
  groups: Group[];
  outwards: 1 | -1;
  from: number;
  first: number;
  end: number;
}

const wanted = (group: Group, half: Half): number => {
  const away = group.map((level) => (level.y - half.from) * half.outwards);
  return (Math.min(...away) + Math.max(...away)) / 2;
};

function lay(groups: readonly Group[], half: Half): number[] | null {
  const at: number[] = [];
  let next = half.first;
  for (const group of groups) {
    const y = Math.max(wanted(group, half), next);
    at.push(y);
    next = y + TAG_PITCH_PX;
  }
  let end = half.end;
  for (let n = at.length - 1; n >= 0; n -= 1) {
    at[n] = Math.min(at[n]!, end);
    end = at[n]! - TAG_PITCH_PX;
  }
  return at.length > 0 && at[0]! < half.first - 0.01 ? null : at;
}

function holds(groups: readonly Group[], half: Half, far: number): boolean {
  const at = lay(groups, half);
  return (
    at !== null &&
    groups.every((group, n) => {
      const away = group.map((level) => (level.y - half.from) * half.outwards);
      return Math.max(Math.min(...away) - at[n]!, at[n]! - Math.max(...away)) <= far;
    })
  );
}

const joined = (groups: readonly Group[], from: number, count: number): Group[] => [
  ...groups.slice(0, from),
  groups.slice(from, from + count).flat(),
  ...groups.slice(from + count),
];

type MayJoin = (one: Level, first: Level) => boolean;

function joinSome(groups: Group[], half: Half, far: number, mayJoin: MayJoin): Group[] | null {
  let longest: Group[] | null = null;
  for (let count = 2; count <= groups.length; count += 1)
    for (let from = groups.length - count; from >= 0; from -= 1) {
      const run = groups.slice(from, from + count);
      const [first] = run[0]!;
      if (!run.every(([one]) => mayJoin(one!, first!))) continue;
      const next = joined(groups, from, count);
      if (holds(next, half, far)) return next;
      if (longest === null || longest.length > next.length) longest = next;
    }
  return longest;
}

const passive: MayJoin = (one, first) => one.like === first.like && one.rank >= RANK.order;
const anyOrder: MayJoin = (one, first) => one.rank === RANK.order && first.rank === RANK.order;
const notHeld: MayJoin = (one, first) => one.like === first.like && one.rank !== RANK.held;

function joinNearest(groups: Group[], half: Half): Group[] | null {
  let best: { at: number; gap: number } | null = null;
  for (let n = 1; n < groups.length; n += 1) {
    const [one] = groups[n - 1]!;
    const [two] = groups[n]!;
    if (!passive(one!, two!)) continue;
    const gap = wanted(groups[n]!, half) - wanted(groups[n - 1]!, half);
    if (best === null || gap < best.gap) best = { at: n - 1, gap };
  }
  return best && joined(groups, best.at, 2);
}

function settle(half: Half, far: number): { groups: Group[]; rest: Level[] } {
  let groups = half.groups;
  while (groups.length > MANY_ROWS) {
    const fewer = joinNearest(groups, half);
    if (!fewer) break;
    groups = fewer;
  }
  const rest: Level[] = [];
  while (groups.length > 0 && !holds(groups, half, far)) {
    const fewer = joinSome(groups, half, far, passive) ?? joinSome(groups, half, far, anyOrder) ?? joinSome(groups, half, far, notHeld);
    if (fewer) {
      groups = fewer;
      continue;
    }
    if (lay(groups, half) !== null) break;
    const least = groups.reduce((at, group, n) => (group[0]!.rank >= groups[at]![0]!.rank ? n : at), 0);
    rest.push(...groups[least]!);
    groups = groups.filter((_, n) => n !== least);
  }
  return { groups, rest };
}

const partsOf = (groups: readonly Group[]) => groups.map((group) => group.map((level) => level.id).join('+')).join('|');

function steady(half: Half, shown: ReadonlySet<string>): { groups: Group[]; rest: Level[] } {
  const now = settle(half, FAR_PX);
  const calm = settle(half, FAR_TO_PART_AGAIN_PX);
  const wasCalm = calm.groups.every((group) => shown.has(partsOf([group])));
  return wasCalm && holds(calm.groups, half, FAR_PX) && calm.rest.length === now.rest.length ? calm : now;
}

const FIRST_AWAY_PX = TAG_PX / 2;

export function packTags(levels: readonly Level[], column: TagColumn, shown: ReadonlySet<string> = new Set()): PackedTags {
  const from = column.last?.y ?? column.top;
  const nearest = (a: Level, b: Level) => a.rank - b.rank || Math.abs(a.y - from) - Math.abs(b.y - from);
  const most = column.most ?? Number.POSITIVE_INFINITY;
  const chosen = new Set([...levels].sort(nearest).slice(0, most));
  const rest = levels.filter((level) => !chosen.has(level));
  const above = levels
    .filter((level) => chosen.has(level) && column.last !== null && level.y < from)
    .sort((a, b) => b.y - a.y || a.rank - b.rank);
  const below = levels.filter((level) => chosen.has(level) && !above.includes(level)).sort((a, b) => a.y - b.y || a.rank - b.rank);
  const alone = (some: Level[]) => some.map((level): Group => [level]);
  const halves: Half[] = [
    { groups: alone(above), outwards: -1, from, first: TAG_PITCH_PX, end: from - column.top - FIRST_AWAY_PX },
    {
      groups: alone(below),
      outwards: 1,
      from,
      first: column.last === null ? FIRST_AWAY_PX : column.last.clock ? BELOW_CLOCK_PX : TAG_PITCH_PX,
      end: column.bottom - from - FIRST_AWAY_PX,
    },
  ];
  const rows: TagRow[] = [];
  for (const half of halves) {
    const settled = steady(half, shown);
    const at = lay(settled.groups, half) ?? [];
    settled.groups.forEach((group, n) => rows.push({ levels: group, y: Math.round(from + half.outwards * at[n]!) }));
    rest.push(...settled.rest);
  }
  return { rows: rows.sort((a, b) => a.y - b.y), rest };
}

export const partOf = (row: TagRow): string => partsOf([row.levels]);

export interface Span {
  left: number;
  right: number;
}

export interface BeyondTag {
  id: string;
  wide: number;
  protects: boolean;
}

const BEYOND_GAP_PX = 6;

function fromTheScale(wides: readonly number[], room: Span, taken: readonly Span[]): number[] | null {
  const rights: number[] = [];
  let right = room.right;
  for (const wide of wides) {
    for (let moved = true; moved;) {
      moved = false;
      for (const span of taken)
        if (right > span.left - BEYOND_GAP_PX && right - wide < span.right + BEYOND_GAP_PX) {
          right = span.left - BEYOND_GAP_PX;
          moved = true;
        }
    }
    if (right - wide < room.left) return null;
    rights.push(right);
    right -= wide + BEYOND_GAP_PX;
  }
  return rights;
}

export interface BeyondRow {
  shown: readonly { id: string; right: number }[];
  more: { count: number; right: number } | null;
}

export function beyondRow(
  nearestFirst: readonly BeyondTag[],
  room: Span,
  taken: readonly Span[],
  moreWide: number,
  alreadyOut = 0,
): BeyondRow {
  const all = fromTheScale(
    nearestFirst.map((tag) => tag.wide),
    room,
    taken,
  );
  if (all && alreadyOut === 0) return { shown: nearestFirst.map(({ id }, n) => ({ id, right: all[n]! })), more: null };
  const first = nearestFirst.find((tag) => tag.protects) ?? nearestFirst[0];
  const kept = new Set<BeyondTag>();
  for (const tag of first ? [first, ...nearestFirst] : []) {
    const next = nearestFirst.filter((one) => kept.has(one) || one === tag);
    if (fromTheScale([...next.map((one) => one.wide), moreWide], room, taken)) kept.add(tag);
  }
  const shown = nearestFirst.filter((tag) => kept.has(tag));
  const at = fromTheScale([...shown.map((tag) => tag.wide), moreWide], room, taken);
  if (!at) return { shown: [], more: null };
  return {
    shown: shown.map(({ id }, n) => ({ id, right: at[n]! })),
    more: { count: nearestFirst.length - shown.length + alreadyOut, right: at[shown.length]! },
  };
}
