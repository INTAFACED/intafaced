/**
 * What a person arranged, taken apart into the pieces that count by themselves, and put together again. Two computers that change different pieces both keep
 * what they did. Only what is named here follows a person to another computer: an order, a permission or an approval has no line here, so none of them can.
 */
import { isRecord } from '@intafaced/contracts/guards';
import {
  SETUP_CHARTS_NAMESPACE,
  SETUP_DESKS_NAMESPACE,
  SETUP_SETTINGS_NAMESPACE,
  type SetupNamespace,
} from '@intafaced/contracts/setup-preferences';

export type Pieces = Map<string, unknown>;
export interface Way {
  readonly in: SetupNamespace;
  /** Nothing of it can be read: no pieces. */
  apart(value: unknown): Pieces;
  /**
   * `here`: what this browser holds, undefined when it holds nothing. What isn't a piece stays as it is there. `lost`: pieces from before anybody wrote times,
   * which now give way to what the account has.
   */
  together(pieces: Pieces, here: unknown, lost?: Pieces): unknown;
  /** Pieces that say where somebody is, not what they arranged. They come along to an empty browser and move nothing in one that is in use. */
  readonly place?: (piece: string) => boolean;
}

/** Whether both hold the same. The service gives the fields of an object back in an order of its own. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((one, i) => same(one, b[i]));
  if (!isRecord(a) || !isRecord(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}
/** As it comes back from the browser and from the service: a field that says `undefined` isn't there. */
const plain = (value: unknown): unknown => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

const ORDER = '#order';
const text = (value: unknown): value is string => typeof value === 'string' && value !== '';
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(text) : []);
/** In the order it was last put in; what came since from elsewhere stands behind. */
function ordered(names: readonly string[], order: unknown): string[] {
  const all = new Set(names);
  return [...new Set([...texts(order).filter((name) => all.has(name)), ...names])];
}

/** One answer, such as the measure an order is typed in. */
const whole = (ns: SetupNamespace): Way => ({
  in: ns,
  apart: (value) => new Map(value === undefined || value === null ? [] : [['', plain(value)]]),
  together: (pieces) => pieces.get('') ?? null,
});
/** Each field by itself, such as one key. `only`: no other field ever leaves this browser. */
const fields = (ns: SetupNamespace, only?: readonly string[]): Way => {
  const goes = (key: string): boolean => !only || only.includes(key);
  return {
    in: ns,
    apart: (value) => new Map(isRecord(value) ? Object.entries(value).flatMap(([key, one]) => (goes(key) ? [[key, plain(one)]] : [])) : []),
    together: (pieces, here) => ({
      ...Object.fromEntries(Object.entries(isRecord(here) ? here : {}).filter(([key]) => !goes(key))),
      ...Object.fromEntries([...pieces].filter(([key]) => goes(key))),
    }),
  };
};
/** A list of things with a name of their own, such as scans. What has none is of this browser alone and stays there, last. */
const list = (ns: SetupNamespace, by = 'id'): Way => {
  const nameOf = (one: unknown): string | null => (isRecord(one) && text(one[by]) && one[by] !== ORDER ? one[by] : null);
  return {
    in: ns,
    apart(value) {
      const named = (Array.isArray(value) ? value : []).flatMap((one: unknown): [string, unknown][] => {
        const name = nameOf(one);
        return name === null || (isRecord(one) && 'told' in one) ? [] : [[name, plain(one)]];
      });
      return new Map(named.length ? [...named, [ORDER, named.map(([name]) => name)]] : []);
    },
    together: (pieces, here) => [
      ...ordered(
        [...pieces.keys()].filter((name) => name !== ORDER),
        pieces.get(ORDER),
      ).map((name) => pieces.get(name)),
      ...(Array.isArray(here) ? here : []).filter((one: unknown) => nameOf(one) === null || (isRecord(one) && 'told' in one)),
    ],
  };
};

/**
 * The desks (`ui/desk/boxes/desks.ts`): each one at each width of screen by itself, so a wide screen never lays out the laptop. Which tab wrote what (`by`)
 * is of this browser. One that was deleted elsewhere can still be brought back here.
 */
const desks: Way = {
  in: SETUP_DESKS_NAMESPACE,
  place: (piece) => piece === 'on' || piece === 'links',
  apart(value) {
    const out: Pieces = new Map(),
      order: string[] = [];
    if (!isRecord(value) || !Array.isArray(value['all'])) return out;
    for (const one of value['all'] as unknown[]) {
      if (!isRecord(one) || !text(one['id']) || order.includes(one['id'])) continue;
      const { id, name, made, at, before } = one;
      order.push(id);
      out.set(`desk/${id}`, plain({ name, made }));
      for (const [width, desk] of Object.entries(isRecord(at) ? at : {}))
        out.set(`at/${width}/${id}`, plain({ desk, ...(isRecord(before) && before[width] ? { before: before[width] } : {}) }));
    }
    out.set('order', order);
    if (text(value['on'])) out.set('on', value['on']);
    if (isRecord(value['links'])) out.set('links', plain(value['links']));
    return out;
  },
  together(pieces, here, lost = new Map()) {
    const was: Record<string, unknown> = isRecord(here) ? here : {},
      ids = [...pieces.keys()].flatMap((piece) => (piece.startsWith('desk/') ? [piece.slice(5)] : [])),
      all = ordered(ids, pieces.get('order')).map((id) => {
        const at: Record<string, unknown> = {},
          before: Record<string, unknown> = {};
        for (const [piece, one] of pieces) {
          const [, width, whose] = /^at\/([^/]+)\/(.*)$/s.exec(piece) ?? [];
          if (whose !== id || !width || !isRecord(one)) continue;
          at[width] = one['desk'];
          if (one['before']) before[width] = one['before'];
        }
        const of = pieces.get(`desk/${id}`);
        return { id, ...(isRecord(of) ? of : {}), at, ...(Object.keys(before).length ? { before } : {}) };
      }),
      listed = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []),
      left = listed(was['all']).filter(
        (one) => !ids.includes(String(one['id'])) && isRecord(one['at']) && Object.keys(one['at']).length > 0,
      ),
      // Arranged on both computers before the account kept desks. This one can be brought back under a name that says where it stood.
      instead = [...lost].flatMap(([piece, one]) => {
        const [, width, id] = /^at\/([^/]+)\/(.*)$/s.exec(piece) ?? [],
          of = listed(was['all']).find((x) => x['id'] === id);
        if (!width || !of || !isRecord(one)) return [];
        const name = text(of['name']) ? of['name'] : (all.find((x) => x.id === id) as { name?: unknown } | undefined)?.name;
        return [
          {
            id: `${id}-${width}-here`,
            name: `${String(name ?? 'Desk').slice(0, 20)} (this computer)`,
            made: null,
            at: { [width]: one['desk'] },
          },
        ];
      }),
      put = [...left, ...instead],
      gone = [...listed(was['gone']).filter((one) => !put.some((x) => x['id'] === one['id'])), ...put];
    return {
      ...was,
      v: 2,
      on: was['on'] ?? pieces.get('on') ?? all[0]?.id,
      all,
      gone: gone.filter((one) => !ids.includes(String(one['id']))).slice(-8),
      links: was['links'] ?? pieces.get('links') ?? {},
    };
  },
};

/** The words somebody gave a row or a whole trade, of all that the box remembers (`base/command/mine.ts`). What they typed stays where they typed it. */
const wordsOnly = list(SETUP_SETTINGS_NAMESPACE, 'word'),
  words: Way = {
    in: SETUP_SETTINGS_NAMESPACE,
    apart: (value) => wordsOnly.apart(isRecord(value) ? value['words'] : null),
    together: (pieces, here) => ({ uses: {}, recent: [], ...(isRecord(here) ? here : {}), words: wordsOnly.together(pieces, []) }),
  };

/** How the ticket opens. On a page that somebody works on it never changes by itself: the 100 they typed would be another amount, or have another leverage. */
export const TICKET: ReadonlySet<string> = new Set([
  'desk:order-preferences',
  'desk:order-unit',
  'phone:order-unit',
  'phone:pro',
  'largest-slippage',
]);
/** `order-margins` isn't here: the leverage somebody picked in a market is a part of the trade they were thinking of on that computer.
 * By the name it is kept under (`live/kept.ts`). A `*` at the end stands for anything after it. */
const FOLLOWS: Readonly<Record<string, Way>> = {
  'desk:boxes': desks,
  'desk:chart:*': fields(SETUP_CHARTS_NAMESPACE),
  'desk:chart-favourites': whole(SETUP_CHARTS_NAMESPACE),
  'desk:chart-tools': whole(SETUP_CHARTS_NAMESPACE),
  'desk:chart-within': whole(SETUP_CHARTS_NAMESPACE),
  'desk:chart-sets': list(SETUP_CHARTS_NAMESPACE),
  'desk:drawings:*': list(SETUP_CHARTS_NAMESPACE),
  'desk:desk': fields(SETUP_SETTINGS_NAMESPACE),
  'desk:keys': fields(SETUP_SETTINGS_NAMESPACE),
  'desk:keys-enabled': whole(SETUP_SETTINGS_NAMESPACE),
  'desk:scans': list(SETUP_SETTINGS_NAMESPACE),
  // By field, so that a switch that lets orders go without a review can never come along with how the ticket opens.
  'desk:order-preferences': fields(SETUP_SETTINGS_NAMESPACE, ['kind', 'leverage', 'sizes', 'sounds']),
  'desk:order-unit': whole(SETUP_SETTINGS_NAMESPACE),
  'largest-slippage': fields(SETUP_SETTINGS_NAMESPACE, ['open', 'close']),
  'desk:tape-from': whole(SETUP_SETTINGS_NAMESPACE),
  'phone:order-unit': whole(SETUP_SETTINGS_NAMESPACE),
  'tax-as': whole(SETUP_SETTINGS_NAMESPACE),
  'phone:pro': whole(SETUP_SETTINGS_NAMESPACE),
  // Where they were when an iPhone sent them to its home screen: the app there is another browser to it (`ui/alerts`).
  'tell-place': whole(SETUP_SETTINGS_NAMESPACE),
  'referral-no': whole(SETUP_SETTINGS_NAMESPACE),
  checklist: fields(SETUP_SETTINGS_NAMESPACE, ['lines', 'holds']),
  command: words,
};
const OPEN = Object.entries(FOLLOWS).flatMap(([name, way]) => (name.endsWith('*') ? [[name.slice(0, -1), way] as const] : []));
/** How it follows them. Null: it stays in this browser. */
export const wayOf = (name: string): Way | null =>
  (Object.hasOwn(FOLLOWS, name) ? FOLLOWS[name] : OPEN.find(([start]) => name.startsWith(start))?.[1]) ?? null;

/** One name for a piece in the record. What it is kept under never has a `#`. */
export const pieceName = (name: string, piece: string): string => `${name}#${piece}`;
export function pieceOf(part: string): { readonly name: string; readonly piece: string } | null {
  const cut = part.indexOf('#');
  return cut < 0 ? null : { name: part.slice(0, cut), piece: part.slice(cut + 1) };
}
