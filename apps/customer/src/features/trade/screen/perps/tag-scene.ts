import type { ChartTier } from './chart-air';
import { isProtective, type ChartTag, type TagTone } from './chart-tags';
import { CLOCK_PX, LAST_PX, RANK, TAG_PX, beyondRow, packTags, partOf, type Level, type Span } from './tag-rows';

const TAG_WIDE_PX = 130;
export const FROM_EDGE_PX = 7;
const TAG_START_PX = 8;
const TAG_END_PX = 7;
const WORD_GAP_PX = 6;
const LEADER_PX = 12;
const LEADER_LEAST_PX = 6;
const CLEAR_OF_CANDLE_PX = 3;
const CHIP_SIDES_PX = 14;
const CHIP_GAP_PX = 4;
const CHIP_FROM_SCALE_PX = 8;
const CHIP_FROM_TIME_PX = 3;
const ROW_GAP_PX = 6;
const BELL_PX = 16;
const TICK_CLEAR_PX = 18;
const EDGE_WIDE_PX = 12;
const UNDER_BAR_PX = 4;

export type Letters = 'word' | 'price' | 'chip';
export type SceneTier = Exclude<ChartTier, 0>;

export interface SceneRoom {
  wide: number;
  plot: number;
  top: number;
  height: number;
  tier: ChartTier;
  newestEnd: number | null;
  taken: { above: readonly Span[]; below: readonly Span[]; bar: (Span & { bottom: number }) | null };
}

export interface LastSpot {
  y: number;
  clock: boolean;
}

export interface GuestLevel {
  id: string;
  price: string;
  words: string;
  y: number | null;
  held: boolean;
}

export interface SceneDraft {
  id: string;
  words: string;
  price: string;
  y: number;
}

export interface SceneText {
  measure(text: string, letters: Letters): number;
  full(tag: ChartTag): string;
  brief(tag: ChartTag): string;
  count(tag: ChartTag, count: number): string;
  more(count: number): string;
}

export type ItemPlace = 'view' | 'above' | 'below' | 'more' | 'edge' | 'draft';

export interface SceneItem {
  id: string;
  at: ItemPlace;
  arrow: '↑' | '↓' | '';
  words: string;
  price: string;
  tone: TagTone;
  solid: boolean;
  tags: readonly ChartTag[];
  left: number;
  wide: number;
  y: number;
}

export interface SceneLevel {
  y: number;
  tone: TagTone;
  solid: boolean;
  drawn: boolean;
  end: number;
  row: { x: number; y: number } | null;
}

export interface GuestSpot {
  left: number;
  wide: number;
  y: number;
}

export interface TagScene {
  items: readonly SceneItem[];
  levels: readonly SceneLevel[];
  guests: ReadonlyMap<string, GuestSpot>;
  edges: readonly { y: number; tone: TagTone; beyond: 'above' | 'below' | null }[];
  covered: readonly { from: number; to: number }[];
}

const MOST: Readonly<Record<SceneTier, number>> = { 1: 1, 2: 3, 3: Number.POSITIVE_INFINITY, 4: Number.POSITIVE_INFINITY };

const inkOf = (tags: readonly ChartTag[]): TagTone => (tags.every((tag) => tag.tone === tags[0]!.tone) ? tags[0]!.tone : 'quiet');

type Placed = { tag: ChartTag; y: number };

function leaderBeyond(inView: readonly Placed[], beyond: readonly Placed[]): Placed | null {
  const first = (list: readonly Placed[]) => list.filter(({ tag }) => isProtective(tag)).sort((a, b) => a.tag.rank - b.tag.rank)[0];
  const out = first(beyond);
  const seen = first(inView);
  return out && (!seen || (out.tag.kind === 'stop' && seen.tag.kind !== 'stop')) ? out : null;
}

const covers = (y: number, above: number, below: number) => ({ from: y - above - TICK_CLEAR_PX / 2, to: y + below + TICK_CLEAR_PX / 2 });

export function sceneOf(
  tags: readonly ChartTag[],
  yOf: (at: number) => number | null,
  room: SceneRoom,
  last: LastSpot | null,
  text: SceneText,
  shown: ReadonlySet<string>,
  guests: readonly GuestLevel[] = [],
  draft: SceneDraft | null = null,
): TagScene {
  const { wide, plot, top, height, tier, taken } = room;
  const placed = tags.map((tag) => ({ tag, y: yOf(tag.at) })).filter((one): one is Placed => one.y !== null);
  const inView = placed.filter(({ y }) => y >= top && y <= height);
  const nearest = (a: { y: number }, b: { y: number }) => Math.abs(a.y - height / 2) - Math.abs(b.y - height / 2);
  const above = placed.filter(({ y }) => y < top).sort(nearest);
  const below = placed.filter(({ y }) => y > height).sort(nearest);
  const lastCover = last ? [covers(last.y, LAST_PX / 2, LAST_PX / 2 + (last.clock ? CLOCK_PX : 0))] : [];
  const levelAt = ({ tag, y }: Placed, row: SceneLevel['row'], end = plot): SceneLevel => ({
    y,
    tone: tag.tone,
    solid: tag.solid,
    drawn: tag.drawn,
    end,
    row,
  });
  const edge = ({ tag, y }: Placed, beyond: 'above' | 'below' | null) => ({ y, tone: tag.tone, beyond });
  if (tier === 0)
    return {
      items:
        placed.length === 0
          ? []
          : [
              {
                id: 'more-edge',
                at: 'edge',
                arrow: '',
                words: text.more(placed.length),
                price: '',
                tone: 'quiet',
                solid: false,
                tags: placed.map(({ tag }) => tag).sort((a, b) => b.at - a.at),
                left: plot - EDGE_WIDE_PX,
                wide: EDGE_WIDE_PX,
                y: TAG_PX / 2,
              },
            ],
      levels: [],
      guests: new Map(),
      edges: [
        ...inView.map((one) => edge(one, null)),
        ...above.map((one) => edge({ ...one, y: top }, 'above')),
        ...below.map((one) => edge({ ...one, y: height }, 'below')),
      ],
      covered: [],
    };

  const held = draft && inView.some(({ tag }) => tag.id === draft.id) ? draft.id : null;
  const free = inView.filter(({ tag }) => tag.id !== held);
  const guestsInView = guests.filter((one): one is GuestLevel & { y: number } => one.y !== null && one.y >= top && one.y <= height);
  const byId = new Map(free.map((one) => [one.tag.id, one]));
  const levels: Level[] = [
    ...free.map(({ tag, y }) => ({ id: tag.id, y, rank: tag.rank, like: tag.kind })),
    ...guestsInView.map((one) => ({ id: one.id, y: one.y, rank: one.held ? RANK.held : RANK.line, like: one.id })),
  ];
  const chipRow = TAG_PX + ROW_GAP_PX;
  const beyond = [...above, ...below].filter(({ tag }) => tag.id !== draft?.id);
  const leads = tier === 1 ? leaderBeyond(free, beyond) : null;
  const most = leads ? 0 : MOST[tier];
  const pick = (list: typeof above) => list.filter((one) => (tier > 1 ? beyond.includes(one) : one === leads));
  const aside = tier === 1 ? beyond.filter((one) => one !== leads) : [];
  const small = tier < 3;
  const chipNeeds = (arrow: string, words: string, price: string) =>
    Math.ceil(
      CHIP_SIDES_PX +
        [arrow, words, price].filter(Boolean).reduce((sum, part) => sum + text.measure(part, 'chip') + CHIP_GAP_PX, -CHIP_GAP_PX),
    );
  const chipsIn = (side: 'above' | 'below', list: typeof above, extra: typeof above): SceneItem[] => {
    if (list.length === 0 && extra.length === 0) return [];
    const arrow = side === 'above' ? '↑' : '↓';
    const said = list.map(({ tag }) => ({ tag, words: small ? tag.role : tag.words, price: text.brief(tag) }));
    const laid = beyondRow(
      said.map(({ tag, words, price }) => ({ id: tag.id, wide: chipNeeds(arrow, words, price), protects: isProtective(tag) })),
      { left: 0, right: plot - CHIP_FROM_SCALE_PX },
      taken[side],
      chipNeeds(arrow, text.more(list.length + extra.length), ''),
      extra.length,
    );
    const chip = (one: Pick<SceneItem, 'id' | 'at' | 'arrow' | 'words' | 'price' | 'tone' | 'tags'>, right: number): SceneItem => {
      const across = chipNeeds(one.arrow, one.words, one.price);
      return {
        ...one,
        solid: false,
        left: right - across,
        wide: across,
        y: side === 'above' ? top + TAG_PX / 2 : height - CHIP_FROM_TIME_PX - TAG_PX / 2,
      };
    };
    const row = laid.shown.map(({ id, right }) => {
      const { tag, words, price } = said.find((one) => one.tag.id === id)!;
      return chip({ id, at: side, arrow, words, price, tone: tag.tone, tags: [tag] }, right);
    });
    if (laid.more) {
      const seen = new Set(laid.shown.map((one) => one.id));
      const hidden = [...extra, ...list.filter(({ tag }) => !seen.has(tag.id))].map(({ tag }) => tag);
      row.push(
        chip(
          {
            id: `more-${side}`,
            at: 'more',
            arrow: extra.length === 0 ? arrow : '',
            words: text.more(laid.more.count),
            price: '',
            tone: 'quiet',
            tags: hidden.sort((a, b) => b.at - a.at),
          },
          laid.more.right,
        ),
      );
    }
    const { bar } = taken;
    const underBar =
      side === 'above' && bar !== null && bar.bottom > top && row.some((one) => one.left < bar.right && one.left + one.wide > bar.left);
    return underBar ? row.map((one) => ({ ...one, y: bar.bottom + UNDER_BAR_PX + TAG_PX / 2 })) : row;
  };

  const upper = chipsIn('above', pick(above), []);
  const upperEnd = upper.length > 0 && tier > 1 ? upper[0]!.y + TAG_PX / 2 + ROW_GAP_PX : top;
  const pack = (chipsBelow: boolean) =>
    packTags(levels, { top: upperEnd, bottom: height - (chipsBelow ? chipRow + CHIP_FROM_TIME_PX : 0), last, most }, shown);
  const chipsBelow = below.length > 0 || aside.length > 0 || levels.length > most;
  const first = pack(chipsBelow);
  const packed = chipsBelow || first.rest.length === 0 ? first : pack(true);

  const priceIn = (tag: ChartTag) => (tier === 1 ? text.brief(tag) : text.full(tag));
  const needs = (words: string, price: string, bell = 0) =>
    TAG_START_PX + bell + text.measure(words, 'word') + (price ? WORD_GAP_PX + text.measure(price, 'price') : 0) + TAG_END_PX;
  const drafts = draft ? [needs(draft.words, draft.price)] : [];
  const rows = packed.rows.map((row) => {
    const guest = guestsInView.find((one) => one.id === row.levels[0]!.id);
    if (guest) return { row, guest, tags: [], price: guest.price, forms: [guest.words], bell: BELL_PX };
    const group = row.levels.map((level) => byId.get(level.id)!.tag);
    const [first] = group;
    const alone = group.length === 1;
    const samePrice = group.every((tag) => tag.price === first!.price);
    const forms = alone ? [first!.words, first!.role] : [text.count(first!, group.length)];
    return { row, guest: null, tags: group, price: samePrice ? priceIn(first!) : '', forms, bell: 0 };
  });
  const least = Math.max(0, ...drafts, ...rows.map(({ forms, price, bell }) => needs(forms[forms.length - 1]!, price, bell)));
  const widest = Math.max(small ? 0 : TAG_WIDE_PX, ...rows.map(({ forms, price, bell }) => needs(forms[0]!, price, bell)));
  const right = wide - FROM_EDGE_PX;
  const spare = room.newestEnd === null ? null : right - Math.ceil(room.newestEnd) - CLEAR_OF_CANDLE_PX;
  const fits = spare !== null && spare - LEADER_LEAST_PX >= least;
  const leader = fits && spare - LEADER_PX < least ? LEADER_LEAST_PX : LEADER_PX;
  const column = Math.ceil(fits ? Math.min(TAG_WIDE_PX, Math.max(least, Math.min(widest, spare - leader))) : Math.min(least, TAG_WIDE_PX));
  const left = Math.floor(right - column);
  const end = left - leader;

  const items: SceneItem[] = [];
  const spots = new Map<string, GuestSpot>();
  const drawn: SceneLevel[] = [];
  for (const { row, guest, tags: group, price, forms, bell } of rows) {
    if (guest) {
      spots.set(guest.id, { left, wide: column, y: row.y });
      drawn.push({ y: guest.y, tone: 'quiet', solid: false, drawn: true, end, row: { x: left, y: row.y } });
      continue;
    }
    const words = forms.find((form) => needs(form, price, bell) <= column) ?? forms[forms.length - 1]!;
    items.push({
      id: partOf(row),
      at: 'view',
      arrow: '',
      words,
      price,
      tone: inkOf(group),
      solid: group.every((tag) => tag.solid),
      tags: group,
      left,
      wide: column,
      y: row.y,
    });
    for (const level of row.levels) drawn.push(levelAt(byId.get(level.id)!, { x: left, y: row.y }, end));
  }
  const rest = packed.rest.map((level) => byId.get(level.id)).filter((one) => one !== undefined);
  for (const one of rest) drawn.push(levelAt(one, null));
  if (draft) {
    const gone = held === null ? null : inView.find(({ tag }) => tag.id === held);
    if (gone) drawn.push(levelAt(gone, null));
    const nearLast = last !== null && lastCover.some(({ from, to }) => draft.y > from && draft.y < to);
    const of = tags.find((tag) => tag.id === draft.id);
    const across = Math.ceil(needs(draft.words, draft.price));
    const at = nearLast ? plot - CHIP_FROM_SCALE_PX - across : right - Math.max(column, across);
    const ahead = rows.filter(({ row, guest }) => !guest && gone && row.levels[0]!.y < gone.y).length;
    items.splice(gone ? ahead : items.length, 0, {
      id: draft.id,
      at: 'draft',
      arrow: '',
      words: draft.words,
      price: draft.price,
      tone: of?.tone ?? 'down',
      solid: false,
      tags: of ? [of] : [],
      left: at,
      wide: nearLast ? across : Math.max(column, across),
      y: draft.y,
    });
    drawn.push({ y: draft.y, tone: of?.tone ?? 'down', solid: false, drawn: false, end: at, row: null });
  }

  items.push(...upper, ...chipsIn('below', pick(below), [...rest, ...aside]));

  return {
    items,
    levels: drawn,
    guests: spots,
    edges: rest.map((one) => edge(one, null)),
    covered: [
      ...lastCover,
      ...[...items.filter((item) => item.at === 'view' || item.at === 'draft'), ...spots.values()].map(({ y }) =>
        covers(y, TAG_PX / 2, TAG_PX / 2),
      ),
    ],
  };
}

export const underTag = (y: number, covered: TagScene['covered']): boolean => covered.some(({ from, to }) => y > from && y < to);

export const shapeOf = (scene: TagScene): string =>
  scene.items
    .map(({ id, at, arrow, words, price, tone, tags }) =>
      [id, at, arrow, words, price, tone, tags.map((tag) => tag.id).join('+')].join('~'),
    )
    .join('|');
