import { boxColours } from '../../../../shared/box-colours';
import { clearTopOf, plotWidth, pricePane, scaleWidthOf } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { observeResize } from '../../../../shared/outside';
import type { ChartHost, ChartSeries, GuestTag, TagBox } from '../../../charts';
import { airFor, barsAhead, giveAir, type ChartTier } from './chart-air';
import { inkOn, type ChartTag, type ForeignLine } from './chart-tags';
import { CLOCK_PX, LAST_PX, TAG_PX, type Span } from './tag-rows';
import {
  FROM_EDGE_PX,
  sceneOf,
  shapeOf,
  type GuestLevel,
  type GuestSpot,
  type LastSpot,
  type Letters,
  type SceneDraft,
  type SceneRoom,
  type SceneText,
  type TagScene,
} from './tag-scene';
import {
  paintEdges,
  paintLastLine,
  paintLastPrice,
  paintLevels,
  paintTicks,
  type AxisTick,
  type BitmapTarget,
  type TagInks,
} from './tag-paint';

const LAST_LEAST_PX = 74;
const LAST_SIDES_PX = 14;
const SMALL_LAST_SIDES_PX = 10;
const SCALE_LEAST_PX = 64;
const OBSTACLES = '.volume-line, .st-price-labels, #tv-attr-logo';
const BAR = '.db-bar';
const LEGEND_UNDER_BAR = 'data-bar-over-legend';
const LAST_UP_PX = (LAST_PX - 1) / 2;
const CLOCK_FROM_TIER = 2;
const QUOTE_GAP_PX = 4;
const QUOTE_CLEAR_OF_LAST_PX = 22;
const QUOTE_CLEAR_OF_TAG_PX = 19;
const LINEAR_OR_LOG = 1;
const LEVEL_KEEPS_PX = 1;
const LEGEND_FROM_PX = 57;
const LEGEND_LEAST_PX = 80;
const LEGEND_SHARE = 0.25;
const NO_AIR = { plot: -1, tier: -1, ahead: -1 };

const TYPE: Readonly<Record<Letters | 'last' | 'smallLast' | 'tick' | 'quote', { weight: number; px: number }>> = {
  word: { weight: 540, px: 11 },
  price: { weight: 510, px: 11 },
  chip: { weight: 495, px: 11 },
  last: { weight: 620, px: 13 },
  smallLast: { weight: 550, px: 12 },
  tick: { weight: 470, px: 11.5 },
  quote: { weight: 550, px: 12 },
};
const letteringOf = (letters: keyof typeof TYPE, family: string, scale = 1) =>
  `${TYPE[letters].weight} ${TYPE[letters].px * scale}px ${family}`;

export interface LayerLast {
  price: string | undefined;
  text: string;
  behind: boolean;
  shownPrice: boolean;
  shownLine: boolean;
  clock: boolean;
}

export interface LayerInputs {
  host: ChartHost;
  tags: readonly ChartTag[];
  foreign: (lines: readonly ForeignLine[]) => readonly ChartTag[];
  last: LayerLast;
  tier: ChartTier;
  showsRange: boolean;
  draft: { id: string; words: string; price: string; y: number | null } | null;
  guests: readonly (GuestTag & { id: string })[];
  text: Pick<SceneText, 'full' | 'brief' | 'count' | 'more'>;
  barColours: string;
}

interface AdoptableLine {
  options(): { price: number; axisLabelVisible: boolean; title?: string };
  applyOptions?(options: Record<string, unknown>): void;
}

interface Drawn {
  scene: TagScene;
  pane: { top: number; height: number };
  plot: number;
  wide: number;
  last: {
    y: number;
    left: number;
    wide: number;
    fill: string;
    ink: string;
    text: string;
    clock: boolean;
    price: boolean;
    line: string | null;
  } | null;
}

type Room = Pick<SceneRoom, 'top' | 'height' | 'wide'>;
interface Obstacles {
  key: string;
  room: Room;
  found: readonly Element[];
  above: Span[];
  below: Span[];
  bar: (Span & { bottom: number }) | null;
}

export type LayerPart = 'last' | 'clock' | 'name' | `tag:${string}`;

export const AWAY = { display: 'none' } as const;
export const putAway = (el: HTMLElement, away: boolean) => {
  const display = away ? AWAY.display : '';
  if (el.style.display !== display) el.style.display = display;
};

export function createTagLayer(onShape: () => void) {
  let inputs: LayerInputs | null = null;
  let series: ChartSeries | null = null;
  let redraw: () => void = () => undefined;
  let version = 0;
  let key = '';
  let shape = '';
  let drawn: Drawn | null = null;
  let ticks: readonly number[] = [];
  let tickRows: readonly number[] = [];
  let pointed: number | null = null;
  let scaleWide = { symbol: '', px: 0, given: -1 };
  let air = NO_AIR;
  let legendTo: { from: string; element: HTMLElement | null } = { from: '', element: null };
  let obstacles: Obstacles | null = null;
  let stopWatching: () => void = () => undefined;
  let inks: { key: string; host: ChartHost; is: TagInks } | null = null;
  let family = { host: null as ChartHost | null, name: '' };
  let clear = { key: '', px: 0 };
  let pencil: CanvasRenderingContext2D | null = null;
  const widths = new Map<string, number>();
  const parts = new Map<LayerPart, HTMLElement>();
  const styled = new WeakMap<HTMLElement, string>();
  const adopted = new WeakSet<object>();

  const familyOf = (host: ChartHost) => {
    if (family.host !== host) {
      family = { host, name: getComputedStyle(host.element).fontFamily };
      widths.clear();
    }
    return family.name;
  };
  const measure = (host: ChartHost) => (text: string, letters: keyof typeof TYPE) => {
    const name = familyOf(host);
    const said = `${letters}|${text}`;
    const known = widths.get(said);
    if (known !== undefined) return known;
    pencil ??= document.createElement('canvas').getContext('2d');
    if (!pencil) return text.length * 6;
    pencil.font = letteringOf(letters, name);
    const width = pencil.measureText(text).width;
    widths.set(said, width);
    return width;
  };
  const inksOf = ({ host, barColours }: LayerInputs): TagInks => {
    if (inks?.key === barColours && inks.host === host) return inks.is;
    const colour = boxColours(host.element);
    inks = {
      key: barColours,
      host,
      is: {
        up: colour('--market-up-text'),
        down: colour('--market-down-text'),
        quiet: colour('--lit-text-2'),
        muted: colour('--lit-text-3'),
        text: colour('--lit-text-1'),
        ground: colour('--lit-on-accent'),
      },
    };
    return inks.is;
  };
  const clearTop = ({ host, tier }: LayerInputs, wide: number, height: number) => {
    const now = `${tier}:${wide}:${height}`;
    if (clear.key !== now) clear = { key: now, px: clearTopOf(host.element) };
    return clear.px;
  };
  const readObstacles = (host: ChartHost, room: Room, key: string, found: readonly Element[]): Obstacles => {
    const box = host.element.getBoundingClientRect();
    const boxes = found.filter((el) => !el.matches(BAR)).map((el) => el.getBoundingClientRect());
    const over = (from: number) =>
      boxes
        .filter((one) => one.width > 0 && one.bottom - box.top > from && one.top - box.top < from + TAG_PX)
        .map((one) => ({ left: one.left - box.left, right: one.right - box.left }));
    const bar = found.find((el) => el.matches(BAR))?.getBoundingClientRect();
    return {
      key,
      room,
      found,
      above: over(room.top),
      below: over(room.height - TAG_PX),
      bar: bar ? { left: bar.left - box.left, right: bar.right - box.left, bottom: bar.bottom - box.top } : null,
    };
  };
  const obstaclesIn = ({ host }: LayerInputs, room: Room): Obstacles => {
    const body = host.element.closest('.chart-body');
    const found = [...(body?.querySelectorAll(`${OBSTACLES}, ${BAR}`) ?? [])];
    const said = `${room.top}:${room.height}:${room.wide}:${body?.hasAttribute(LEGEND_UNDER_BAR)}`;
    const same = obstacles !== null && obstacles.found.length === found.length && found.every((el, i) => el === obstacles?.found[i]);
    if (obstacles && same && obstacles.key === said) return obstacles;
    obstacles = readObstacles(host, room, said, found);
    if (same) return obstacles;
    stopWatching();
    stopWatching = observeResize(found, () => {
      if (!obstacles || inputs?.host !== host) return;
      const { above, below, bar } = obstacles;
      obstacles = readObstacles(host, obstacles.room, obstacles.key, obstacles.found);
      if (JSON.stringify([above, below, bar]) === JSON.stringify([obstacles.above, obstacles.below, obstacles.bar])) return;
      key = '';
      redraw();
    });
    return obstacles;
  };
  const adopt = (host: ChartHost): ForeignLine[] =>
    (host.main.priceLines() as readonly AdoptableLine[]).flatMap((line) => {
      const options = line.options();
      if (options.axisLabelVisible) {
        adopted.add(options);
        line.applyOptions?.({ axisLabelVisible: false });
      }
      return adopted.has(options) ? [{ price: options.price, title: options.title ?? '' }] : [];
    });
  const widen = ({ host, tier }: LayerInputs, lastWide: number) => {
    if (scaleWide.symbol !== host.symbol) scaleWide = { symbol: host.symbol, px: 0, given: scaleWide.given };
    scaleWide.px = Math.max(scaleWide.px, lastWide + FROM_EDGE_PX - 1, tier === 0 ? 0 : SCALE_LEAST_PX);
    if (scaleWide.given === scaleWide.px) return;
    scaleWide.given = scaleWide.px;
    host.main.priceScale().applyOptions?.({ minimumWidth: scaleWide.px });
  };
  const lastOf = (now: LayerInputs, height: number, plot: number, scale: number): Drawn['last'] => {
    const { host, last, tier } = now;
    if (last.price === undefined) return null;
    const at = host.main.priceToCoordinate(chartValue(last.price));
    if (at === null) return null;
    const { text } = last;
    const small = tier < CLOCK_FROM_TIER;
    const wide = Math.ceil(measure(host)(text, small ? 'smallLast' : 'last')) + (small ? SMALL_LAST_SIDES_PX : LAST_SIDES_PX);
    const across = small ? wide : Math.max(LAST_LEAST_PX, wide);
    widen(now, across);
    const beyond = at < 0 || at > height;
    const y = Math.round(Math.min(Math.max(at, LAST_UP_PX), height - LAST_UP_PX - 1));
    const inkNow = inksOf(now);
    const fill = last.behind || beyond ? inkNow.quiet : (host.main.lastValueData(true).color ?? inkNow.quiet);
    const shown = scale > 0 && tier > 0;
    return {
      y,
      left: plot + scale - FROM_EDGE_PX - across,
      wide: across,
      fill,
      ink: inkOn(fill, inkNow.ground, inkNow.text),
      text,
      clock: shown && last.clock && !small && y + LAST_UP_PX + 1 + CLOCK_PX <= height,
      price: shown && last.shownPrice,
      line: last.shownLine && !beyond && !last.behind && tier > 0 ? fill : null,
    };
  };
  const newestEnd = ({ host }: LayerInputs, plot: number): number | null => {
    const time = host.chart.timeScale();
    const { barSpacing } = time.options();
    const room = (time.scrollPosition() + barsAhead(host)) * barSpacing;
    return room > 0 ? plot - room : null;
  };

  const lay = (): Drawn | null => {
    const now = inputs;
    if (!now || series !== now.host.main) return null;
    const { host, tier } = now;
    const pane = pricePane(host);
    const scale = scaleWidthOf(host.main);
    const plot = plotWidth(host);
    if (pane.height <= 0 || plot <= 0) return null;
    const seen = [
      version,
      host.main.coordinateToPrice(0),
      host.main.coordinateToPrice(pane.height),
      pane.top,
      pane.height,
      plot,
      scale,
      newestEnd(now, plot),
      host.main.priceLines().length,
    ].join();
    if (drawn && seen === key) return drawn;
    key = seen;
    const wide = plot + scale;
    const top = clearTop(now, wide, pane.height);
    const last = lastOf(now, pane.height, plot, scale);
    const yOf = (price: number) => host.main.priceToCoordinate(price);
    const tags = [...now.tags, ...now.foreign(adopt(host))];
    const spot: LastSpot | null = last && (last.price || last.clock) ? { y: last.y, clock: last.clock } : null;
    const draftY = now.draft ? (now.draft.y === null ? yOf(chartValue(now.draft.price)) : now.draft.y - pane.top) : null;
    const draft: SceneDraft | null =
      now.draft && draftY !== null
        ? {
            ...now.draft,
            price: now.text.full({ price: now.draft.price } as ChartTag),
            y: Math.min(Math.max(draftY, TAG_PX / 2), pane.height - TAG_PX / 2),
          }
        : null;
    const guests = now.guests.map((one): GuestLevel => ({ ...one, price: one.shownPrice, y: yOf(chartValue(one.price)) }));
    const taken = tags.length > 0 ? obstaclesIn(now, { top, height: pane.height, wide }) : { above: [], below: [], bar: null };
    const scene = sceneOf(
      tags,
      yOf,
      { wide, plot, top, height: pane.height, tier, newestEnd: newestEnd(now, plot), taken },
      spot,
      { ...now.text, measure: measure(host) },
      new Set(drawn?.scene.items.filter((item) => item.at === 'view').map((item) => item.id)),
      guests,
      draft,
    );
    drawn = { scene, pane, plot, wide, last };
    return drawn;
  };

  const style = (el: HTMLElement, left: number, top: number, wide: number | null, more: Readonly<Record<string, string>> = {}) => {
    const said = JSON.stringify([left, top, wide, more]);
    if (styled.get(el) === said) return;
    styled.set(el, said);
    el.style.transform = `translate(${left}px, ${top}px)`;
    if (wide !== null) el.style.inlineSize = `${wide}px`;
    for (const [name, value] of Object.entries(more)) el.style.setProperty(name, value);
  };
  const placeTag = (el: HTMLElement, spot: GuestSpot | undefined, paneTop: number, tall?: number) => {
    putAway(el, spot === undefined);
    if (spot) style(el, spot.left, paneTop + spot.y - TAG_PX / 2, spot.wide, tall === undefined ? {} : { 'block-size': `${tall}px` });
  };
  const place = (part: LayerPart, el: HTMLElement, now: Drawn) => {
    const { last, pane, scene, plot } = now;
    if (part === 'last') {
      putAway(el, !last?.price);
      if (last?.price) style(el, last.left, pane.top + last.y - LAST_UP_PX, last.wide, { background: last.fill, color: last.ink });
    } else if (part === 'clock') {
      putAway(el, !last?.clock);
      if (last?.clock) style(el, last.left, pane.top + last.y + LAST_UP_PX + 1, last.wide);
    } else if (part === 'name') {
      putAway(el, !last?.price);
      if (last?.price) style(el, plot, pane.top + last.y - TAG_PX / 2, null);
    } else {
      const item = scene.items.find((one) => one.id === part.slice(4));
      placeTag(el, item, pane.top, item?.at === 'edge' ? pane.height : undefined);
    }
  };
  const keepLegendClear = ({ element }: ChartHost, { scene, pane }: Drawn) => {
    const deep = LEGEND_FROM_PX + Math.max(LEGEND_LEAST_PX, pane.height * LEGEND_SHARE);
    const beside = scene.items.filter(({ at, y }) => (at === 'view' || at === 'draft') && y - TAG_PX / 2 < deep);
    const from = beside.length === 0 ? '' : `${Math.min(...beside.map(({ left }) => left))}px`;
    if (from === legendTo.from && element === legendTo.element) return;
    legendTo = { from, element };
    element.style.setProperty('--pc-tag-start', from);
  };
  const placeAll = () => {
    const now = lay();
    if (!now) return;
    const shapeNow = shapeOf(now.scene);
    if (shapeNow !== shape) {
      shape = shapeNow;
      onShape();
    }
    for (const [part, el] of parts) place(part, el, now);
    for (const { id, element } of inputs?.guests ?? []) placeTag(element, now.scene.guests.get(id), now.pane.top);
    if (!inputs) return;
    keepLegendClear(inputs.host, now);
    const wanted = airFor(now.plot, inputs.tier);
    const ahead = Math.min(wanted, Math.round(barsAhead(inputs.host) * inputs.host.chart.timeScale().options().barSpacing));
    if (air.plot === now.plot && air.tier === inputs.tier && air.ahead === ahead) return;
    air = { plot: now.plot, tier: inputs.tier, ahead };
    giveAir(inputs.host, wanted - ahead, inputs.showsRange);
  };

  const fontOf = (letters: keyof typeof TYPE, host: ChartHost) => (scale: number) => letteringOf(letters, familyOf(host), scale);
  const beneath = (target: BitmapTarget) => {
    const now = lay();
    if (!now || !inputs) return;
    const inkNow = inksOf(inputs);
    target.useBitmapCoordinateSpace((scope) => {
      if (now.last?.line) paintLastLine(scope, now.last.y, now.plot, now.last.line);
      paintLevels(scope, now.scene, inkNow);
      paintEdges(scope, now.scene, inkNow, now.plot);
    });
  };
  const ownScale = ({ host, tier }: LayerInputs) =>
    tier > 0 && Number((host.chart.options().rightPriceScale as { mode?: number } | undefined)?.mode ?? 0) <= LINEAR_OR_LOG;
  const beside = (target: BitmapTarget) => {
    const now = lay();
    if (!now || !inputs) return;
    const { host, tier } = inputs;
    const inkNow = inksOf(inputs);
    const said: AxisTick[] = ownScale(inputs)
      ? ticks.flatMap((price) => {
          const y = host.main.priceToCoordinate(price);
          return y === null ? [] : [{ y, text: host.main.priceFormatter().format(price) }];
        })
      : [];
    tickRows = said.map(({ y }) => y);
    const under = pointed === null ? [] : [{ from: pointed - QUOTE_CLEAR_OF_TAG_PX, to: pointed + QUOTE_CLEAR_OF_TAG_PX }];
    target.useBitmapCoordinateSpace((scope) => {
      paintTicks(scope, said, [...now.scene.covered, ...under], now.wide - now.plot, fontOf('tick', host), inkNow.muted);
      const { last, plot } = now;
      if (last?.price)
        paintLastPrice(
          scope,
          { ...last, left: last.left - plot },
          fontOf(tier < CLOCK_FROM_TIER ? 'smallLast' : 'last', host),
          last.fill,
          last.ink,
        );
    });
  };

  const ticksUnder = (y: number | null) => (y === null ? '' : tickRows.filter((row) => Math.abs(row - y) < QUOTE_CLEAR_OF_TAG_PX).join());
  const keepTicks = (prices: number[]): string[] => {
    ticks = [...prices];
    return prices.map(() => '');
  };
  const pane = [
    { zOrder: () => 'bottom', renderer: () => ({ draw: beneath }) },
    { zOrder: () => 'top', renderer: () => ({ draw: placeAll }) },
  ];
  const axis = [{ zOrder: () => 'normal', renderer: () => ({ draw: beside }) }];

  return {
    primitive: {
      bind: (to: ChartSeries) => {
        series = to;
        drawn = null;
        key = '';
        stopWatching();
        obstacles = null;
        air = NO_AIR;
        scaleWide = { symbol: '', px: 0, given: -1 };
        to.applyOptions({ priceFormat: { tickmarksFormatter: keepTicks } });
      },
      attached: (param: { requestUpdate: () => void }) => void (redraw = param.requestUpdate),
      detached: () => {
        redraw = () => undefined;
        stopWatching();
        obstacles = null;
      },
      updateAllViews: () => undefined,
      paneViews: () => pane,
      priceAxisPaneViews: () => axis,
      priceAxisViews: () => [],
    },
    take: (next: LayerInputs | null) => {
      inputs = next;
      version += 1;
    },
    redraw: () => redraw(),
    hold: (part: LayerPart, el: HTMLElement | null) => {
      if (!el) return void parts.delete(part);
      parts.set(part, el);
      if (drawn) place(part, el, drawn);
      else putAway(el, true);
      redraw();
    },
    now: () => drawn,
    boxes: (): readonly TagBox[] => {
      const now = lay();
      if (!now) return [];
      const { last, scene, wide } = now;
      const rows = [...scene.items.filter((item) => item.at !== 'edge'), ...scene.guests.values()].map(({ left, y, wide: across }) => ({
        left,
        right: left + across,
        top: y - TAG_PX / 2,
        bottom: y + TAG_PX / 2,
      }));
      for (const { y, end } of scene.levels) rows.push({ left: 0, right: end, top: y - LEVEL_KEEPS_PX, bottom: y + LEVEL_KEEPS_PX });
      if (last?.price || last?.clock)
        rows.push({
          left: last.left,
          right: wide,
          top: last.y - LAST_UP_PX,
          bottom: last.y + LAST_UP_PX + 1 + (last.clock ? CLOCK_PX : 0),
        });
      return rows;
    },
    point: (y: number | null) => {
      if (y === pointed) return;
      const before = ticksUnder(pointed);
      pointed = y;
      if (ticksUnder(y) !== before) redraw();
    },
    letters: (text: string, letters: keyof typeof TYPE) => (inputs ? measure(inputs.host)(text, letters) : 0),
    quoteSpot: (y: number, needs: number): { left: number; wide: number } | null => {
      if (!drawn) return null;
      const { last, scene, wide: across } = drawn;
      if (across === drawn.plot) return { left: across - QUOTE_GAP_PX - needs, wide: needs };
      const wide = Math.max(needs, last?.wide ?? 0);
      const rows = [...scene.items.filter((item) => item.at === 'view' || item.at === 'draft'), ...scene.guests.values()];
      const clear = [
        across - FROM_EDGE_PX,
        ...rows.filter((row) => Math.abs(row.y - y) < QUOTE_CLEAR_OF_TAG_PX).map((row) => row.left - QUOTE_GAP_PX),
      ];
      const nearLast =
        last !== null &&
        ((last.price && Math.abs(last.y - y) < QUOTE_CLEAR_OF_LAST_PX) ||
          (last.clock && Math.abs(last.y + LAST_UP_PX + CLOCK_PX / 2 - y) < QUOTE_CLEAR_OF_LAST_PX));
      if (nearLast) clear.push(last.left - QUOTE_GAP_PX);
      return { left: Math.min(...clear) - wide, wide };
    },
  };
}

export type TagLayer = ReturnType<typeof createTagLayer>;
