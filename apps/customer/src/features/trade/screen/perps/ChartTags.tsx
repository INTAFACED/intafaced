import {
  memo,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button, moveFocusByArrow } from '@intafaced/ui/lit';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import {
  ChartLookContext,
  chartsCopy,
  countdownText,
  secondsToClose,
  showsCountdown,
  useClockSecond,
  type ChartHost,
  type GripKind,
  type TagRail,
} from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { priceFormat } from '../chart/chart-data';
import { chartValue } from '../../../../shared/chart-value';
import type { ChartTier } from './chart-air';
import { countOf, tagsOf, type ChartTag } from './chart-tags';
import { chartTagsCopy } from './chart-tags-copy';
import { CrosshairQuote } from './CrosshairQuote';
import { createTagLayer, type LayerPart, type TagLayer } from './tag-layer';
import type { SceneItem } from './tag-scene';
import './chart-tags.css';

export interface CandleClock {
  openMs: number;
  stepMs: number;
  offsetMs: number;
}

interface Props {
  host: ChartHost | null;
  rail: TagRail;
  lines: readonly ChartOrderLine[];
  lastPrice: string | undefined;
  behind: boolean;
  clock: CandleClock | null;
  base: string;
  quote: string;
  tier: ChartTier;
  showsRange: boolean;
}

const NONE: readonly ChartOrderLine[] = [];
const HANDS = ['onPointerDown', 'onPointerMove', 'onPointerUp', 'onPointerCancel', 'onLostPointerCapture'] as const;
const reach = (rail: TagRail, kind: GripKind) =>
  Object.fromEntries(HANDS.map((hand) => [hand, (event: PointerEvent<HTMLElement>) => rail.exits?.grips[kind]?.hands[hand](event)]));
const GRIPS = ['stop', 'target', 'entry'] as const satisfies readonly GripKind[];
const DRAFT_ID = 'draft';

export function ChartTags(props: Props) {
  return props.host ? <Tags key={props.host.symbol} {...props} host={props.host} /> : null;
}

function Tags({ host, rail, lines, lastPrice, behind, clock, base, quote, tier, showsRange }: Props & { host: ChartHost }) {
  const { t } = chartTagsCopy.useCopy();
  const { accessibleColours, language, timeZone, upColor } = usePreferences();
  const look = useContext(ChartLookContext);
  const said = useSyncExternalStore(rail.subscribe, rail.said, rail.said);
  const [, setShape] = useState(0);
  const [layer] = useState(() => createTagLayer(() => setShape((n) => n + 1)));
  const [open, setOpen] = useState<string | null>(null);
  const [hands] = useState(() => ({ stop: reach(rail, 'stop'), target: reach(rail, 'target'), entry: reach(rail, 'entry') }));
  const format = useMemo(() => priceFormat(host.tickSize, language).formatter, [host.tickSize, language]);
  const tags = useMemo(() => tagsOf(lines, [], base, t), [lines, base, t]);
  const full = (tag: Pick<ChartTag, 'price'>) => {
    const decimals = (text: string) => text.split('.')[1]?.length ?? 0;
    const onTick = format(chartValue(tag.price));
    return decimals(tag.price) > decimals(host.tickSize) ? displayAmount(tag.price) : onTick;
  };
  const held = rail.exits?.draft ?? null;
  const gripOf = (tag: ChartTag | undefined) => {
    const kind = GRIPS.find((one) => one === tag?.id);
    const grip = kind && rail.exits?.grips[kind];
    return grip && tag && chartValue(grip.price) === tag.at ? { kind, hands: hands[kind] } : null;
  };
  const lastText = lastPrice === undefined ? '' : format(chartValue(lastPrice));
  layer.take({
    host,
    tags,
    foreign: (found) => tagsOf(NONE, found, base, t),
    last: {
      price: lastPrice,
      text: lastText,
      behind,
      shownPrice: look.mainMarkers && look.mainPriceLabel,
      shownLine: look.mainMarkers && look.mainPriceLine,
      clock: clock !== null && showsCountdown(look),
    },
    tier,
    showsRange,
    draft:
      held && held.price !== ''
        ? { id: held.kind === 'entry' ? DRAFT_ID : held.kind, words: t('Tag draft'), price: held.price, y: held.y }
        : null,
    guests: [...rail.guests].map(([id, one]) => ({ id, ...one })),
    text: {
      full,
      brief: (tag) => displayAmount(tag.price),
      count: (tag, count) => countOf(tag.kind, count, t),
      more: (count) => t('Count more', { count }),
    },
    barColours: `${accessibleColours}:${upColor}`,
  });
  useSeriesPrimitive(host.main, null, layer.primitive, {
    paint: layer.redraw,
    scene:
      [tags, lastPrice, behind, clock?.openMs, tier, showsRange, said, accessibleColours, upColor, look, format].map(String).join() +
      tags.map((tag) => tag.id + tag.price + tag.words).join(),
  });

  const stage = host.element.parentElement;
  if (!stage) return null;
  const items = layer.now()?.scene.items ?? [];
  const shown = items.find((item) => item.id === open);
  const close = () => setOpen(null);
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && open !== null) {
      event.stopPropagation();
      return close();
    }
    moveFocusByArrow(event);
  };
  const overChart = (event: WheelEvent<HTMLElement>) =>
    host.element.firstElementChild?.dispatchEvent(
      new (event.nativeEvent.constructor as typeof globalThis.WheelEvent)('wheel', event.nativeEvent),
    );
  const said_ = (tag: ChartTag) => t('Name at', { name: tag.name, price: full(tag), quote });
  const labelOf = (item: SceneItem): string => {
    if (item.at === 'draft') return t('Name draft', { price: item.price, quote });
    const [first] = item.tags;
    const name = item.tags.map(said_).join('; ');
    if (item.at === 'above') return t('Name above', { name });
    if (item.at === 'below') return t('Name below', { name });
    const grip = item.tags.length === 1 ? gripOf(first) : null;
    return grip ? t(grip.kind === 'entry' ? 'Name drag stop' : 'Name drag', { name }) : name;
  };
  return createPortal(
    <>
      <span className="chart-tags-first-rows" data-toasts-below="" aria-hidden="true" />
      {items.length === 0 ? null : (
        <div
          className="chart-tags"
          role="group"
          aria-label={t('Tags name')}
          data-testid="chart-tags"
          onKeyDown={onKeys}
          onWheel={overChart}
          onPointerLeave={close}
          onBlur={(event: FocusEvent<HTMLElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget)) close();
          }}
        >
          {items.map((item, n) => (
            <Tag
              key={item.id}
              item={item}
              layer={layer}
              first={n === 0}
              label={labelOf(item)}
              hands={gripOf(item.tags[0])?.hands}
              show={setOpen}
            />
          ))}
        </div>
      )}
      {shown && shown.at !== 'draft' ? <Detail item={shown} scene={layer} words={(tag) => [tag.name, `${full(tag)} ${quote}`]} /> : null}
      <Last layer={layer} text={lastText} name={look.mainMarkers && look.mainName ? host.symbol : null} />
      {clock ? <Clock layer={layer} clock={clock} /> : null}
      <CrosshairQuote host={host} layer={layer} rail={rail} clock={(seconds) => stamp(seconds * 1000, timeZone)} />
    </>,
    stage,
  );
}

const useHeld = (layer: TagLayer, part: LayerPart) => useState(() => (el: HTMLElement | null) => layer.hold(part, el))[0];

const Tag = memo(function Tag({
  item,
  layer,
  first,
  label,
  hands,
  show,
}: {
  item: SceneItem;
  layer: TagLayer;
  first: boolean;
  label: string;
  hands: object | undefined;
  show: (id: string) => void;
}) {
  const hold = useHeld(layer, `tag:${item.id}`);
  return (
    <Button
      ref={hold}
      tone="bare"
      className="chart-tag"
      data-testid="chart-tag"
      data-at={item.at}
      data-ink={item.tone}
      data-kind={item.tags[0]?.kind ?? 'draft'}
      data-price={item.tags.length === 1 ? item.tags[0]!.price : undefined}
      data-count={item.tags.length}
      data-grip={hands ? 'true' : undefined}
      tabIndex={first ? 0 : -1}
      aria-label={label}
      onClick={() => show(item.id)}
      onFocus={() => show(item.id)}
      onPointerEnter={() => show(item.id)}
      {...hands}
    >
      <span className="chart-tag-words">
        {item.arrow ? `${item.arrow} ` : ''}
        {item.words}
      </span>
      {item.price ? <span className="chart-tag-price">{item.price}</span> : null}
    </Button>
  );
});

function Detail({ item, scene, words }: { item: SceneItem; scene: TagLayer; words: (tag: ChartTag) => [string, string] }) {
  const now = scene.now();
  if (!now) return null;
  const low = item.y > now.pane.height / 2;
  const y = now.pane.top + item.y;
  const style = {
    insetInlineEnd: `${now.wide - item.left - (item.at === 'view' ? 0 : item.wide)}px`,
    ...(low
      ? { insetBlockEnd: `calc(100% - ${y - (item.at === 'view' ? -9 : 13)}px)` }
      : { insetBlockStart: `${y + (item.at === 'view' ? -9 : 13)}px` }),
  };
  return (
    <div className="chart-tag-detail" aria-hidden="true" data-testid="chart-tag-detail" style={style}>
      {item.tags.map((tag) => {
        const [name, price] = words(tag);
        return (
          <div key={tag.id} data-ink={tag.tone}>
            <span>{name}</span>
            <b>{price}</b>
          </div>
        );
      })}
    </div>
  );
}

function Last({ layer, text, name }: { layer: TagLayer; text: string; name: string | null }) {
  const last = useHeld(layer, 'last');
  const named = useHeld(layer, 'name');
  return (
    <>
      <span ref={last} hidden className="chart-last" data-testid="chart-last-price" aria-hidden="true">
        {text}
      </span>
      {name ? (
        <span ref={named} hidden className="chart-last-name" aria-hidden="true">
          <span>{name}</span>
        </span>
      ) : null}
    </>
  );
}

function Clock({ layer, clock: { openMs, stepMs, offsetMs } }: { layer: TagLayer; clock: CandleClock }) {
  const { t } = chartsCopy.useCopy();
  const hold = useHeld(layer, 'clock');
  const time = countdownText(secondsToClose(openMs, stepMs, useClockSecond(offsetMs)));
  return (
    <span
      ref={hold}
      hidden
      role="timer"
      aria-label={t('Candle closes in', { time })}
      className="chart-last-clock"
      data-testid="candle-countdown"
    >
      {time}
    </span>
  );
}
