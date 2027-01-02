/**
 * The box: what is open, what is typed, what is chosen, and what every key does to that. It draws nothing and knows no React.
 *
 * Four rules hold everywhere:
 *  1. The list belongs to the text. Only typing or opening changes its order. What appears later goes below, what disappears keeps its
 *     place, crossed out. So no row ever moves under a finger that is about to press Enter.
 *  2. Enter counts only for what was drawn. If the row under it changed meaning in the last moment, the press does nothing and says so.
 *  3. A trade never goes further than the one review. Only ⌘↵ or the button confirms it, once, after it has stood there for a moment.
 *  4. The market in front of the person is read once, when the box opens.
 */
import { bringOthers, heard, inTheirWords } from './heard.ts';
import { samePicture } from './account-picture.ts';
import { questionsOn } from './suggestion.ts';
import { abs, cmp, mul, sub } from '../dec.ts';
import type { Draft, MarketId, Outcome, Plug, Refused, Reviewed, Time } from '../../plug.ts';
import { visitAt } from '../../places.ts';
import { ADDRESS, idea } from './lines.ts';
import { Mine, type Shelf, shelfOf } from './mine.ts';
import { did, forgetDid, lastDid, undoOf } from './did.ts';
import {
  type Act,
  type Ask,
  type Do,
  type Group,
  type Host,
  type Line,
  type Row,
  type Seen,
  type Undo,
  UNREAD,
  actsOf,
  again,
  find,
  lastRow,
  loading,
  marketsOf,
  missing,
  placesOf,
  val,
} from './rows.ts';
import { answered } from './words.ts';
import { openReview } from '../warm-review.ts';
import { closeBy, maySelect } from './close-by.ts';
import { lacking } from './over-time.ts';
import { asksHeld } from './which.ts';
import { answered as wasAnswered, leftUnanswered, unanswered } from './unanswered.ts';
import { goodUntil } from '../good-until.ts';
import { scheduleLists } from '../spread-orders.ts';
import { MOD_WORDS } from '../keys.ts';
import { borrowedNow } from '../borrowed.ts';
import { bringManual, manual, manualSays, pageHow } from '../manual.ts';

export interface AskNow {
  ask: Ask;
  values: Readonly<Record<string, string>>;
  at: number;
  wrong: { field: string; words: string } | null;
}
export interface MenuNow {
  row: Row;
  text: string;
  acts: readonly Act[];
  at: number;
}
/**
 * `reading`: the plug checks everything again. `ready`: it stands there to be confirmed. `sending`: it is on its way and nothing can stop
 * or repeat it. `unanswered`: it may have gone out, and nobody sends it again.
 */
export interface ReviewNow {
  draft: Draft;
  state: 'reading' | 'ready' | 'sending' | 'done' | 'refused' | 'unanswered';
  reviewed: Reviewed | null;
  outcome: Outcome | null;
  /** One sentence for the person, whatever the state. */
  words: string;
  /** False for the first moment and after its time is over: then nothing confirms it. */
  awake: boolean;
}
export interface State {
  open: boolean;
  step: 'list' | 'ask' | 'review';
  text: string;
  /** Raised when the whole text should be selected, so that the next letter replaces it. */
  select: number;
  /** What Tab would add behind the text. */
  ghost: string;
  groups: readonly Group[];
  /** The same rows in one line. */
  rows: readonly Row[];
  /** The chosen row, or -1. */
  at: number;
  /** What can be done with the chosen row. The first is Enter, the second ⌘↵. */
  acts: readonly Act[];
  menu: MenuNow | null;
  ask: AskNow | null;
  review: ReviewNow | null;
  /** Why the last press did nothing, or what a pasted idea left out. */
  hint: string | null;
  /** Raised with each press that did nothing on purpose. */
  refused: number;
  /** What can't be read right now, in full sentences. */
  missing: readonly string[];
  loading: boolean;
  /** Something is being done and hasn't answered yet. */
  working: boolean;
}

/** One key, as a browser tells it. */
export interface Key {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}
export interface Options {
  now?: () => Time;
  /** Runs something later. For tests. */
  later?: (f: () => void, ms: number) => void;
  shelf?: Shelf;
  copy?: (text: string) => void;
  /** Gives the person a file. */
  save?: (name: string, type: string, text: string) => void;
}

/** A change this young can't have been seen: Enter doesn't count for it. */
export const UNSEEN = 600;
/** The review sleeps this long after it was drawn, so that a double press on Review can't confirm. */
export const ASLEEP = 700;
/** Closed for less than this, the box opens with the same text; after an action, for less. */
export const KEEP = 90_000,
  KEEP_AFTER = 15_000,
  WARM = 20_000;

const CLOSED: State = {
  open: false,
  step: 'list',
  text: '',
  select: 0,
  ghost: '',
  groups: [],
  rows: [],
  at: -1,
  acts: [],
  menu: null,
  ask: null,
  review: null,
  hint: null,
  refused: 0,
  missing: [],
  loading: false,
  working: false,
};

export class Command {
  private s: State = CLOSED;
  private on = new Set<() => void>();
  private off: (() => void)[] = [];
  private seen: Seen;
  private plug: Plug;
  private host: Host;
  private now: () => Time;
  private later: (f: () => void, ms: number) => void;
  private copy: (text: string) => void;
  private file: (name: string, type: string, text: string) => void;
  private get undo(): Undo | null {
    return lastDid(this.plug)?.undo ?? null;
  }
  private set undo(u: Undo | null) {
    if (u) did(this.plug, { words: u.words, undo: u });
    else forgetDid(this.plug);
  }
  /** The markets the figures in the list follow, and how to stop. */
  private follows = '';
  private unfollow: (() => void)[] = [];
  /** The same for what an answer is read from, such as the fees of a week: nobody fetches those unless they are watched. */
  private reads: Row['from'];
  private unread: (() => void) | undefined;
  private warm: { id: MarketId; off: (() => void)[] } | null = null;
  private asked = 0;
  readonly mine: Mine;
  /** When each row last changed its meaning without the person doing anything. */
  private changed = new Map<string, Time>();
  private kept: { text: string; row: string | null; here: MarketId | null; until: Time } | null = null;
  private recall = -1;
  /** Somebody signed in saw it open. What they typed is theirs: once they are gone it is neither written down nor shown again. */
  private theirs = false;
  private turn = 0;
  private armed = 0;
  private ran = false;
  private alternatives: readonly string[] = [];
  private spoken = false;

  constructor(plug: Plug, host: Host, o: Options = {}) {
    this.plug = plug;
    this.host = host;
    this.now = o.now ?? Date.now;
    this.later = o.later ?? ((f, ms) => void setTimeout(f, ms));
    this.copy =
      o.copy ?? ((t) => void globalThis.navigator?.clipboard?.writeText(t)?.catch(() => this.no('Your browser didn’t allow copying.')));
    this.mine = new Mine(o.shelf ?? shelfOf(plug), this.now);
    this.file = o.save ?? saveFile;
    this.seen = this.sight(null, new Map());
  }
  private sight(here: MarketId | null, volume: Seen['volume']): Seen {
    return {
      plug: this.plug,
      host: this.host,
      mine: this.mine,
      here,
      volume,
      now: this.now,
      places: () => placesOf(this.host),
      undo: () => this.undo,
      alternatives: () => this.alternatives,
      spoken: () => this.spoken,
    };
  }
  /** The product around the box, as it is now. */
  around(host: Host): void {
    this.host = host;
    this.seen = { ...this.seen, host };
  }

  // ---- being read
  read = (): State => this.s;
  /** True while the current line came from on-device speech capture. */
  isSpoken = (): boolean => this.spoken;
  watch = (f: () => void): (() => void) => {
    this.on.add(f);
    return () => void this.on.delete(f);
  };
  private put(next: Partial<State>): void {
    this.s = { ...this.s, ...next };
    for (const f of Array.from(this.on)) f();
  }
  /** Nothing happened, and this is why. */
  private no(why: string): void {
    this.put({ hint: why, refused: this.s.refused + 1 });
  }

  private isPerson(): boolean {
    return val(this.plug.who.read())?.as === 'person';
  }
  /** What stands in the field, for the next time. A box that outlived its person's sign-out remembers nothing. */
  private recent(text: string): void {
    if (!this.theirs || this.isPerson()) this.mine.recent(text);
  }

  // ---- open and close
  open(text = ''): void {
    if (this.s.open) {
      if (text) this.type(text);
      return;
    }
    // Somebody who typed before the pages were here gets the answer that knows them.
    if (!manual.heads().length) void bringManual().then(() => this.paged());
    void bringOthers().then(() => this.reheard());
    const here = this.host.here(),
      quotes = val(this.plug.quotes.read()) ?? {};
    this.seen = this.sight(here, new Map(Object.entries(quotes).map(([id, q]) => [id, Number(q.volume24h ?? 0)])));
    this.changed.clear();
    this.recall = -1;
    this.ran = false;
    this.alternatives = [];
    this.spoken = false;
    // A trade that didn't name its market must not come back in front of another one.
    const isPerson = this.isPerson(),
      k = this.kept && !text && this.now() < this.kept.until && this.kept.here === here && (!this.theirs || isPerson) ? this.kept : null;
    this.kept = null;
    this.theirs = isPerson;
    const alive = this.s.review?.state === 'sending' ? this.s.review : null;
    this.s = {
      ...CLOSED,
      open: true,
      refused: this.s.refused,
      select: this.s.select + (k ? 1 : 0),
      ...(alive ? { step: 'review' as const, review: alive } : {}),
    };
    this.listen();
    this.list(k?.text ?? text, k?.row ?? null);
  }
  close(): void {
    if (!this.s.open) return;
    for (const f of [...this.off.splice(0), ...this.unfollow.splice(0)]) f();
    this.follows = '';
    this.unread?.();
    this.unread = this.reads = undefined;
    // The review that comes next still needs it.
    const warm = this.warm;
    if (warm)
      this.later(() => {
        if (this.warm === warm && !this.s.open) this.cool();
      }, WARM);
    leftUnanswered();
    const { text, rows, at, review } = this.s;
    const unresolvedSpoken =
      this.alternatives.length > 0 ||
      isSpokenAsk(rows) ||
      (this.spoken && rows.some((r) => (r.id === 'line' || r.id === 'spoken:conflict') && !!r.off));
    if (text && !unresolvedSpoken) this.recent(text);
    this.kept =
      text && !unresolvedSpoken
        ? { text, row: rows[at]?.id ?? null, here: this.seen.here, until: this.now() + (this.ran ? KEEP_AFTER : KEEP) }
        : null;
    // A review that was only being read or looked at is gone with the box. One that is on its way isn't.
    const alive = review?.state === 'sending' ? review : null;
    if (!alive) this.turn++;
    this.alternatives = [];
    this.spoken = false;
    this.put({ ...CLOSED, refused: this.s.refused, select: this.s.select, review: alive });
  }
  /** The key that opens the box: again, it opens the actions of the chosen row; once more, it closes them. */
  toggle(): void {
    if (!this.s.open) this.open();
    else if (this.s.menu) this.put({ menu: null });
    else if (this.s.step === 'list') this.menu();
  }
  private listen(): void {
    const { plug } = this,
      look = (): void => {
        this.theirs ||= this.isPerson();
        this.soon('all');
      },
      d = plug.daily,
      p = plug.person,
      r = plug.rest,
      m = plug.money;
    for (const l of [
      ...(d ? [d.alerts, d.lists, d.inbox] : []),
      ...(p ? [p.standing, p.devices, p.security, ...(p.settings ? [p.settings] : []), ...(p.telling ? [p.telling] : [])] : []),
      ...(r?.rules ? [r.rules] : []),
      ...(m ? [m.moves] : []),
      ...(m?.mayLeave ? [m.mayLeave] : []),
      ...(questionsOn(plug)
        ? [
            ...(plug.lines ? [plug.lines.now, ...(plug.lines.worstDay ? [plug.lines.worstDay] : [])] : []),
            ...(plug.bills ? [plug.bills] : []),
            ...(plug.holds ? [plug.holds] : []),
            ...(plug.safeMoney ? [plug.safeMoney.status] : []),
            ...scheduleLists(plug),
          ]
        : []),
      plug.account,
      ...(plug.waits ? [plug.waits] : []),
      ...(plug.copy ? [plug.copy.now] : []),
      ...(plug.nextDoor ? [plug.nextDoor] : []),
      ...(plug.more ? [plug.more.rooms, plug.more.holds] : []),
      ...(plug.also ? [plug.also] : []),
      plug.markets,
      plug.positions,
      plug.orders,
      plug.dangers,
      plug.who,
      plug.watchlist,
      ...(plug.trades ? [plug.trades] : []),
      ...(m?.trades ? [m.trades] : []),
      // Nobody else may have asked for them: on Home the first question about a setup would find none.
      ...(plug.notes ? [plug.notes.read] : []),
    ])
      this.off.push(l.watch(look));
    this.off.push(this.mine.watch(look));
  }

  /** What has changed since the rows were last read, and isn't read yet. */
  private due: 'all' | 'prices' | null = null;
  /**
   * One new price changes the account, the positions, the warnings and more, and each of them says so by itself. All of them are read once, right after the
   * last one and before the browser draws. Read at each, the whole search ran up to five times for one price, also in the middle of a press.
   * A press that takes a row reads what is due first (`ahead`), so it never acts on a row of before.
   */
  private soon(what: 'all' | 'prices'): void {
    if (!this.s.open) return;
    if (this.due === null) queueMicrotask(this.catchUp);
    if (this.due !== 'all') this.due = what;
  }
  private catchUp = (): void => {
    const { due } = this;
    this.due = null;
    if (due === 'all') this.refresh();
    // A figure that only follows a price stays in its row, whatever else was read.
    if (due) this.tick();
  };

  // ---- the list
  /** What is typed. The rows are there when this returns. */
  type(text: string): void {
    if (!this.s.open) return;
    if (text === this.s.text && !this.spoken && !this.alternatives.length) return;
    this.alternatives = [];
    this.spoken = false;
    if (this.recall >= 0 && text !== this.mine.kept.recent[this.recall]) this.recall = -1;
    this.list(text, null);
  }
  /**
   * Nothing answers these words, the screen says: what stands nearest comes in its place, and never an empty list. Only the screen knows, because it answers
   * some questions itself beside the rows. A press that is already on its way meets rows nobody has seen, so it doesn't count.
   */
  near(text: string): void {
    const s = this.s;
    if (!s.open || s.step !== 'list' || s.text !== text || s.rows.length || !text.trim() || s.loading) return;
    const groups = closeBy(this.seen, text),
      rows = groups.flatMap((g) => g.rows);
    if (!rows.length) return;
    // The same rows as a moment ago stay as they stood: where somebody is among them, and what they have seen.
    const was = this.stoodBy?.text === text ? this.stoodBy : null,
      same = !!was && was.rows.map((r) => r.id).join() === rows.map((r) => r.id).join();
    this.show({ groups, rows, at: same ? was.at : maySelect(groups, text) ? 0 : -1 });
    if (!same) for (const r of rows) this.changed.set(r.id, this.now());
    this.nearTo = text;
    this.lacks(text);
  }
  /** The words whose rows are only what stands nearest. Null: the rows answer them. */
  private nearTo: string | null = null;
  /** What stood there before the box asked once more whether something answers. */
  private stoodBy: { text: string; rows: readonly Row[]; at: number } | null = null;
  private lacks(text: string): void {
    if (val(this.plug.who.read())?.as === 'person') unanswered(text, this.names());
  }
  /** The people this person gave a name: nobody else reads those. */
  private names(): string[] {
    return (val(this.plug.money?.people.read()) ?? []).flatMap((p) => (p.name ? [p.name] : []));
  }
  /** What was heard by on-device speech recognition, with competing N-best transcripts. Never sends or confirms. */
  say(text: string, alternatives: readonly string[] = []): void {
    if (!this.s.open) return;
    const sameAlts =
      this.spoken && this.alternatives.length === alternatives.length && this.alternatives.every((a, i) => a === alternatives[i]);
    if (text === this.s.text && sameAlts) return;
    const prevById = new Map(this.s.rows.map((r) => [r.id, r.means]));
    const had = this.s.text.trim().length > 0;
    this.recall = -1;
    this.spoken = true;
    this.alternatives = alternatives;
    this.list(text, null);
    // A voice transcript arriving right before Enter must never hijack an in-flight keypress: guard newly arrived/changed rows with UNSEEN.
    const now = this.now();
    for (const r of this.s.rows) {
      if (r.thing.is === 'more') continue;
      if (had || prevById.get(r.id) !== r.means) this.changed.set(r.id, now);
    }
  }
  /** Pasted text. An address or a trade idea is turned into a line the person can read; anything else is left to the field. */
  paste(raw: string, whole: boolean): boolean {
    const t = raw.trim();
    if (!whole || this.s.step !== 'list') return false;
    if (ADDRESS.test(t)) {
      this.type(t);
      return true;
    }
    const i = idea(t);
    if (!i || !/\s/.test(t)) return false;
    this.type(i.line);
    this.put({ hint: i.left.length ? `Left out: ${i.left.join('; ')}.` : 'Read from what you pasted. Check it.' });
    return true;
  }
  /** Looks for these words as typing them would, for nobody: nothing opens, changes or is said. The browser has prepared the code by the time somebody types. */
  rehearse(text: string): void {
    find(this.seen, text);
  }
  /** The manual's pages are here. Whoever already opened the actions or chose another row keeps what is under their hand. */
  private paged(): void {
    const { open, step, text, hint, menu, rows, at } = this.s;
    if (!open || step !== 'list' || !(pageHow(text) || manualSays(text))) return;
    // A late page must not erase a refusal or take the place of a saved scan under Enter.
    const selected = rows[at]?.thing;
    if (hint || menu || at > 0 || (selected?.is === 'place' && selected.place.kind === 'scan')) return this.refresh();
    this.list(text, null);
    // Enter may already be on its way to the row that stood here.
    this.s.rows.forEach((r, i) => rows[i]?.id === r.id || this.changed.set(r.id, this.now()));
  }
  /** German and Spanish are here. What was typed before that is read once more, unless somebody has chosen something meanwhile. */
  private reheard(): void {
    const { open, step, text, hint, menu, rows, at } = this.s;
    if (!open || step !== 'list' || hint || menu || at > 0 || heard(text) === text) return;
    this.list(text, null);
    this.s.rows.forEach((r, i) => rows[i]?.id === r.id || this.changed.set(r.id, this.now()));
  }
  private list(text: string, choose: string | null, requireChoice = false): void {
    let groups: readonly Group[] = [],
      hint: string | null = null;
    wasAnswered();
    this.nearTo = null;
    try {
      groups = find(this.seen, text);
    } catch (e) {
      // The rows of the words before must never stand under these: Enter would open another trade than the one typed.
      hint = 'This line can’t be read here.';
      reportError(e);
    }
    const rows = groups.flatMap((g) => g.rows),
      isMissing = !!lacking({ plug: this.plug }, text);
    const at = choose ? rows.findIndex((r) => r.id === choose) : -1;
    this.changed.clear();
    this.show({
      ...(this.s.review?.state === 'sending' ? {} : { step: 'list' as const, ask: null }),
      text,
      groups,
      rows,
      // On a spoken disambiguation ("$50 or $15?"), nothing is preselected so Enter alone cannot pick.
      at: at >= 0 ? at : requireChoice || isSpokenAsk(rows) || (isMissing && !maySelect(groups, text)) ? -1 : rows.length ? 0 : -1,
      menu: null,
      hint,
    });
    if (isMissing) this.lacks(text);
  }
  /** Figures that follow a price are kept fresh in their own row. Nothing else moves. */
  private follow(rows: readonly Row[]): void {
    const from = rows.find((r) => r.from)?.from;
    if (from !== this.reads) {
      this.unread?.();
      this.reads = from;
      this.unread = from?.watch(() => this.soon('all'));
    }
    const ids = [...new Set(rows.flatMap((r) => r.of ?? []))],
      key = ids.join();
    if (key === this.follows) return;
    this.follows = key;
    for (const f of this.unfollow.splice(0)) f();
    for (const id of ids) this.unfollow.push(this.plug.quote(id).watch(() => this.soon('prices')));
  }
  /** The price and the book of the market a trade names are read from the moment it is named, so that its review has them at once. */
  private heat(id: MarketId | null): void {
    if (!id || id === this.warm?.id) return;
    this.cool();
    const none = (): void => {},
      off = [this.plug.quote(id).watch(none), this.plug.book(id).watch(none)];
    for (const setting of this.host.tradeSettings?.(id) ?? []) off.push(setting.watch(() => this.soon('all')));
    this.warm = { id, off };
  }
  private cool(): void {
    for (const f of this.warm?.off ?? []) f();
    this.warm = null;
  }
  private tick(): void {
    if (!this.s.open || this.s.step !== 'list') return;
    let same = true;
    const fresh = (r: Row): Row => {
      if (!r.of) return r;
      let now: Row | null;
      try {
        now = again(this.seen, r, this.s.text);
      } catch (e) {
        reportError(e);
        if (r.gone) return r;
        same = false;
        this.changed.set(r.id, this.now());
        return { ...r, gone: true };
      }
      if (!now) return r;
      if (now.means !== r.means) {
        // A late quote can turn “open the book” into “copy the spread”. Show it now and guard a press already on its way.
        if (r.id !== 'answer' || now.id !== r.id) return r;
        this.changed.set(r.id, this.now());
      } else if (now.title === r.title && now.note === r.note && now.off === r.off && sameCopy(now, r)) return r;
      same = false;
      return now;
    };
    const groups = this.s.groups.map((g) => ({ title: g.title, rows: g.rows.map(fresh) }));
    if (!same) this.show({ groups, rows: groups.flatMap((g) => g.rows) });
  }
  private show(next: Partial<State>): void {
    const s = { ...this.s, ...next },
      row = s.rows[s.at];
    const line = s.rows.find((r) => r.id === 'line')?.thing as Line | undefined;
    const more = (line?.said.next ?? s.rows.find((r) => r.typed)?.next)?.find(
      (n) => n.length > s.text.length && n.toLowerCase().startsWith(s.text.toLowerCase()),
    );
    // Why a press did nothing leaves with the reason: a sentence that is read by now isn't still getting ready.
    const { hint } = s,
      says = (r: Row): boolean => r.off === hint && !r.gone,
      over = hint !== null && !('hint' in next) && this.s.rows.some(says) && !s.rows.some(says);
    this.put({
      ...next,
      ...(over ? { hint: null } : {}),
      acts: row ? actsOf(this.seen, row) : [],
      ghost: s.text && more ? more.slice(s.text.length) : '',
      missing: missing(this.plug, s.text),
      loading: loading(this.plug),
    });
    this.follow(s.rows);
    const draft = line?.said.draft;
    this.heat(draft && 'market' in draft ? (draft.market ?? null) : null);
  }
  /** The account or the market changed while the box is open. The order stays; only what a row says may change. */
  private refresh(): void {
    if (!this.s.open || this.s.step !== 'list') return;
    const { text, groups, rows, at } = this.s,
      now = this.now(),
      names = new Map(rows.map((r) => [r.id, r]));
    if (!rows.length || this.nearTo === text) {
      // The answer may be here by now. If it isn't, the screen asks for the nearest again before anything is painted.
      this.stoodBy = this.nearTo === text ? { text, rows, at } : null;
      this.list(text, null);
      for (const r of this.s.rows) this.changed.set(r.id, now);
      return;
    }
    // Run `find` once and reuse its rows by id so live ticks avoid O(rows * deeds) rebuilds via `again`.
    let foundGroups: readonly Group[];
    try {
      foundGroups = find(this.seen, text);
    } catch (e) {
      // Never leave stale rows standing under a line that can no longer be read.
      reportError(e);
      this.changed.clear();
      this.show({ groups: [], rows: [], at: -1, menu: null, hint: 'This line can’t be read here.' });
      return;
    }
    const foundRows = foundGroups.flatMap((g) => g.rows);
    if (isSpokenAsk(foundRows) && !isSpokenAsk(rows)) {
      for (const r of foundRows) this.changed.set(r.id, now);
      this.show({ groups: foundGroups, rows: foundRows, at: -1, menu: null });
      return;
    }
    const byId = new Map<string, Row>();
    for (const g of foundGroups) for (const r of g.rows) byId.set(r.id, r);
    let same = true;
    /** Warnings that nobody can confirm now each say so in their own place, so the line that says it for all of them isn't needed. */
    const warned = rows.some((r) => r.id.startsWith('danger:'));
    const turned = (was: Row): Row => {
      let r = byId.get(was.id) ?? null;
      // They can be read again: the worst of them takes the place of the line that stood there for them, and the others come below.
      const back = !r && was.id === UNREAD ? foundRows.find((x) => x.thing.is === 'danger' && !names.has(x.id)) : undefined;
      if (back) {
        names.set(back.id, back);
        this.changed.set(back.id, now);
        same = false;
        return back;
      }
      if (!r) {
        try {
          r = again(this.seen, was, text);
        } catch (e) {
          reportError(e);
          r = null;
        }
      }
      if (!r) {
        if (was.gone) return was;
        same = false;
        this.changed.set(was.id, now);
        // The scan may be of whoever was signed in a moment ago, and its name is their own word.
        return {
          ...was,
          gone: true,
          ...(was.thing.is === 'place' && was.thing.place.kind === 'scan' ? { title: 'Saved scan', note: '' } : {}),
        };
      }
      const other = turnedInto(was, r);
      if (
        !other &&
        sameCopy(r, was) &&
        r.title === was.title &&
        r.note === was.note &&
        r.off === was.off &&
        r.word === was.word &&
        !was.gone
      )
        return freshen(was, r);
      same = false;
      if (other || was.gone) this.changed.set(was.id, now);
      return r;
    };
    const kept: Group[] = groups.map((g) => ({ title: g.title, rows: g.rows.map(turned) }));
    const lineChanged =
      byId.get('line')?.means !== names.get('line')?.means || byId.get('spoken:conflict')?.means !== names.get('spoken:conflict')?.means;
    // The trades came after the words, or one more was opened: each is an answer to the question, and no price makes a new one.
    const asksTrade = foundRows.some((r) => asksHeld(r.off));
    const late = foundGroups.flatMap((g) => {
      const fresh = g.rows.filter(
        (r) =>
          !names.has(r.id) &&
          !(warned && r.id === UNREAD) &&
          (r.thing.is !== 'more' || lineChanged || asksTrade || this.spoken) &&
          !/^(market|place):/.test(r.id),
      );
      return fresh.length ? [{ title: g.title, rows: fresh }] : [];
    });
    for (const g of late) {
      const last = kept.at(-1);
      same = false;
      for (const r of g.rows) this.changed.set(r.id, now);
      if (last?.title === g.title) kept[kept.length - 1] = { title: g.title, rows: [...last.rows, ...g.rows] };
      else kept.push(g);
    }
    const menu = this.s.menu && !names.has(this.s.menu.row.id) ? null : this.s.menu;
    if (same) {
      if (loading(this.plug) !== this.s.loading || missing(this.plug, this.s.text).length !== this.s.missing.length) this.show({});
      else this.s = { ...this.s };
      return;
    }
    const all = kept.flatMap((g) => g.rows),
      mine = menu && all.find((r) => r.id === menu.row.id);
    this.show({ groups: kept, rows: all, at, menu: menu && mine ? this.menuOf(mine, menu.text, menu) : null });
  }
  choose(at: number): void {
    if (at >= 0 && at < this.s.rows.length && at !== this.s.at) this.show({ at, hint: null, menu: null });
  }
  private move(by: number): void {
    const n = this.s.rows.length;
    if (!n) return;
    if (this.s.at < 0) return this.choose(by > 0 ? 0 : n - 1);
    this.choose(Math.max(0, Math.min(n - 1, this.s.at + by)));
  }
  /** To the first row of the next or the previous group. */
  private jump(way: 1 | -1): void {
    const starts: number[] = [];
    let i = 0;
    for (const g of this.s.groups) {
      starts.push(i);
      i += g.rows.length;
    }
    const to = way === 1 ? (starts.find((x) => x > this.s.at) ?? i - 1) : (starts.reverse().find((x) => x < this.s.at) ?? 0);
    this.choose(to);
  }

  // ---- doing
  /** The rows of now, right before a press takes one. What only stands nearest has to stay there for it, with the moment it came. */
  private ahead(): void {
    this.catchUp();
    const { text } = this.s,
      nearest = this.nearTo === text,
      since = new Map(this.changed);
    this.refresh();
    if (!nearest || this.s.rows.length) return;
    this.near(text);
    for (const r of this.s.rows) if (!this.changed.has(r.id) && since.has(r.id)) this.changed.set(r.id, since.get(r.id)!);
  }
  /** The row changed a moment ago, or is gone: a press that was already on its way doesn't count. For a screen that goes by itself where a row leads. */
  turned(row: Row): boolean {
    this.ahead();
    const now = this.s.rows.find((r) => r.id === row.id),
      changed = this.changed.get(row.id);
    return !now || !!now.gone || turnedInto(row, now) || (changed !== undefined && this.now() - changed < UNSEEN);
  }
  /** Says that a press didn't count, and why. */
  wait(): void {
    this.no('This just changed. Look again, then press Enter.');
  }
  /** Does one action of a row: the row's first when `id` is left out. A click, a key and the list of actions all come through here. */
  run(row: Row | undefined, id?: string): void {
    if (!row || !this.s.open || this.s.step !== 'list' || this.s.working) return;
    // The plug may know more than what was last drawn.
    this.ahead();
    const now = this.s.rows.find((r) => r.id === row.id);
    if (!now || now.gone) return this.no('It isn’t there any more.');
    const changed = this.changed.get(row.id);
    if (turnedInto(row, now) || (changed !== undefined && this.now() - changed < UNSEEN))
      return this.no('This just changed. Look again, then press Enter.');
    const acts = actsOf(this.seen, now),
      act = id ? acts.find((a) => a.id === id) : acts[0];
    if (!act) return;
    if (act.off) {
      // A line that asks something back is no dead end: Enter steps to its first answer, a second Enter takes it.
      const answer =
        (now.thing.is === 'line' || now.id === 'spoken:conflict') && act === acts[0]
          ? this.s.rows.findIndex((r) => r.thing.is === 'more')
          : -1;
      return answer > 0 ? this.show({ at: answer, hint: act.off, menu: null }) : this.no(act.off);
    }
    if (now.id === 'step:undo') return this.takeBack();
    const text = this.s.text.trim().toLowerCase();
    if (
      now.id !== 'line' &&
      now.thing.is !== 'more' &&
      !now.typed &&
      !/^(step:(again|undo)|wish|waiting|ready|hold|move|topic):?/.test(now.id)
    )
      this.mine.used(now.id, text);
    else if (now.thing.is === 'line' && now.thing.word) this.mine.used(`word:${now.thing.word}`, '');
    if (now.id !== 'question') this.keepLast(now, act);
    this.do(act.do);
  }
  /** What can be done again with one key. Never a move of money out, and not what only prepares something. */
  private keepLast(r: Row, a: Act): void {
    if (
      /^(copy|line|told|save)$/.test(a.do.to) ||
      /^(alias|unword|forget|save|edit|drop|copy)$/.test(a.id) ||
      /^(step:|beside|money|move:|wish:|waiting:|ready:|hold:|do:(send|move|wait|use my|clear|forget the)|more:|look)/.test(r.id)
    )
      return;
    const t = r.thing;
    if (t.is === 'line') {
      const d = t.said.draft;
      if (!d || d.do === 'withdraw') return;
      return this.mine.last({ row: r.id, act: a.id, text: t.line, here: 'market' in d ? (d.market ?? null) : null });
    }
    if (r.typed) return this.mine.last({ row: r.id, act: a.id, text: this.s.text.trim(), here: this.seen.here });
    this.mine.last({ row: r.id, act: a.id });
  }
  /** ⌘. does the last thing again. Money goes to its review, like always. */
  repeat(): void {
    if (!this.s.open || this.s.step !== 'list' || this.s.working) return;
    let r: Row | null = null;
    try {
      r = lastRow(this.seen);
    } catch (e) {
      reportError(e);
    }
    if (!r?.do) return this.no(this.mine.kept.last ? 'The last thing can’t be done again now.' : 'There is nothing to do again yet.');
    this.do(r.do);
  }
  private takeBack(): void {
    if (this.s.working) return;
    const u = this.undo;
    if (!u || !(u.still?.() ?? true)) return this.no('There is nothing to undo.');
    if (u.do.to !== 'review') this.undo = null;
    this.do(u.do);
  }
  private do(d: Do): void {
    switch (d.to) {
      case 'line':
        this.alternatives = [];
        this.spoken = false;
        // What is put into the field is what somebody would type there, in the language they chose.
        return this.list(d.select ? d.text : inTheirWords(d.text), d.select ?? null, !!d.select);
      case 'stay': {
        const later = d.run();
        if (d.undo) this.undo = d.undo;
        this.put({ step: 'list', ask: null, menu: null, hint: d.said ?? (this.s.ask ? 'Saved.' : null) });
        this.refresh();
        this.show({});
        void later?.then((no) => {
          if (!no) return;
          // It was taken back already, so there is nothing left to undo.
          if (d.undo && this.undo === d.undo) this.undo = null;
          if (this.s.open && this.s.step === 'list' && !this.s.working) this.no(no.words);
          else this.host.told?.(no.words, false);
        });
        return;
      }
      case 'late':
        return this.do(d.make());
      case 'work':
        return this.work(d.run, d.words);
      case 'told':
        return this.tell(d);
      case 'save':
        this.file(d.name, d.type, d.text);
        return this.tell({ words: `Saved as ${d.name}`, good: true });
      case 'ask':
        this.asked = this.now();
        return this.put({
          step: 'ask',
          menu: null,
          hint: null,
          ask: { ask: d.ask, values: Object.fromEntries(d.ask.fields.map((f) => [f.id, f.first])), at: 0, wrong: null },
        });
      case 'copy':
        if (!d.text) return this.no('There is nothing to copy yet.');
        this.copy(d.text);
        return this.put({ menu: null, hint: `Copied ${d.text}` });
      case 'go':
        this.ran = true;
        this.close();
        return d.run();
      case 'look':
        this.ran = true;
        this.close();
        // On Home the other account stands beside the person's own, and only its own desk can close it.
        void (d.address === null ? (borrowedNow(this.plug) ?? this.plug) : this.plug).look?.(d.address).then(
          (r) => {
            if ('refused' in r) this.host.told?.(r.words, false);
            // The page they borrowed it from, as "Leave" does.
            else if (r.back !== undefined) this.host.visit?.(visitAt(new URL(r.back, location.origin)));
          },
          () => this.host.told?.('That account can’t be read right now.', false),
        );
        return;
      case 'review': {
        // Nobody tells this box what came of a review. An order that is gone later may have been filled, so it never says it was cancelled.
        const back = this.host.tells || d.draft.do === 'cancel' ? null : undoOf(this.plug, d.draft);
        if (back) this.undo = back;
        if (this.host.review) {
          this.ran = true;
          this.close();
          return this.host.review(d.draft);
        }
        return this.look(d.draft);
      }
    }
  }
  /** Runs once, whatever is pressed meanwhile. When the box is closed before it answers, the product says what came of it. */
  private work(run: () => Promise<Do>, words = 'One moment.'): void {
    if (this.s.working) return;
    const turn = ++this.turn;
    this.put({ working: true, menu: null, hint: words });
    const end = (d: Do): void => {
      const here = turn === this.turn && this.s.open;
      if (here) this.put({ working: false, hint: null });
      if (here) return this.do(d);
      if (d.to === 'told') {
        if (d.undo) this.undo = d.undo;
        this.host.told?.(d.words, d.good);
      } else if (d.to === 'ask') this.host.told?.('That needs one more step. Do it again to finish it.', false);
      else if (d.to === 'save') this.file(d.name, d.type, d.text);
    };
    run().then(end, () =>
      end({ to: 'told', words: 'No response. It may have gone through, so check before you do it again.', good: false }),
    );
  }
  private tell(d: { words: string; good: boolean; field?: string; undo?: Undo; stays?: true; over?: true }): void {
    if (d.undo) this.undo = d.undo;
    const { ask } = this.s,
      wrong = !d.good && !d.over && ask && ask.ask.fields.length ? (d.field ?? ask.ask.fields[0]!.id) : null;
    if (ask && wrong)
      return this.put({
        ask: {
          ...ask,
          wrong: { field: wrong, words: d.words },
          at: Math.max(
            0,
            ask.ask.fields.findIndex((f) => f.id === wrong),
          ),
        },
        refused: this.s.refused + 1,
      });
    if (d.good && !d.stays && this.host.told) {
      const { told } = this.host;
      this.ran = true;
      this.s = { ...this.s, text: '' };
      this.close();
      return told(d.words, true);
    }
    this.put({ step: 'list', ask: null, menu: null });
    if (d.good && !d.stays) this.list('', null);
    else {
      this.refresh();
      this.changed.clear();
    }
    this.put({ hint: d.words, ...(d.good ? {} : { refused: this.s.refused + 1 }) });
  }

  // ---- the list of actions
  menu(row: Row | undefined = this.s.rows[this.s.at]): void {
    if (!row || this.s.step !== 'list') return;
    const at = this.s.rows.findIndex((r) => r.id === row.id);
    if (at >= 0 && at !== this.s.at) this.show({ at });
    this.put({ menu: this.menuOf(this.s.rows[at] ?? row, ''), hint: null });
  }
  private menuOf(row: Row, text: string, prior?: MenuNow): MenuNow {
    const q = text.trim().toLowerCase(),
      all = actsOf(this.seen, row);
    const acts = q
      ? all.filter((a) =>
          q.split(/\s+/).every((w) =>
            (a.title + ' ' + (a.also ?? ''))
              .toLowerCase()
              .split(/[^\p{L}\p{N}]+/u)
              .some((x) => x.startsWith(w)),
          ),
        )
      : all;
    // Feed updates can insert a Close action ahead of an alert. If the choice went away,
    // leave Enter unassigned until the trader moves or edits the filter.
    const selected = prior?.acts[prior.at];
    const at = prior ? acts.findIndex((a) => a.id === selected?.id && a.title === selected.title) : 0;
    return { row, text, acts, at };
  }
  menuType(text: string): void {
    if (this.s.menu) this.put({ menu: this.menuOf(this.s.menu.row, text) });
  }
  menuChoose(at: number): void {
    const m = this.s.menu;
    if (m && at >= 0 && at < m.acts.length) this.put({ menu: { ...m, at } });
  }
  menuRun(at = this.s.menu?.at ?? -1): void {
    const m = this.s.menu,
      a = m?.acts[at];
    if (m && a) this.run(m.row, a.id);
  }

  // ---- questions
  answer(field: string, value: string): void {
    const a = this.s.ask;
    if (a) this.put({ ask: { ...a, values: { ...a.values, [field]: value }, wrong: a.wrong?.field === field ? null : a.wrong } });
  }
  askAt(at: number): void {
    const a = this.s.ask;
    if (a && at !== a.at && at >= 0 && at < a.ask.fields.length) this.put({ ask: { ...a, at } });
  }
  submit(): void {
    const a = this.s.ask;
    if (!a || this.s.working) return;
    // A sheet without a field is there to be read: a doubled press of the Enter that opened it says nothing.
    if ((a.ask.grave || !a.ask.fields.length) && this.now() - this.asked < ASLEEP) return this.no('Read it first.');
    if (a.ask.until && this.now() >= a.ask.until) return this.no('This is too old to confirm. Go back and do it again.');
    const d = a.ask.done(a.values);
    if (!('to' in d))
      return this.put({
        ask: {
          ...a,
          wrong: d,
          at: Math.max(
            0,
            a.ask.fields.findIndex((f) => f.id === d.field),
          ),
        },
        refused: this.s.refused + 1,
      });
    this.do(d);
  }

  // ---- the one review
  private look(draft: Draft): void {
    const turn = ++this.turn;
    this.armed = 0;
    this.put({
      step: 'review',
      menu: null,
      hint: null,
      review: { draft, state: 'reading', reviewed: null, outcome: null, words: 'Checking the price and your account.', awake: false },
    });
    const got = (r: Reviewed | Refused): void => {
      const v = this.s.review;
      if (turn !== this.turn || !v) return;
      this.put({
        review: 'refused' in r ? { ...v, state: 'refused', words: r.words } : { ...v, state: 'ready', reviewed: r, words: r.words },
      });
    };
    openReview(this.plug, draft).then(got, () => got({ refused: 'failed', words: 'This can’t be checked right now. Nothing was sent.' }));
  }
  /** The review stands on the screen since this moment. The hook says it, after the picture was painted. */
  drawn(id: string): void {
    const v = this.s.review;
    if (v?.state !== 'ready' || v.reviewed?.id !== id || this.armed) return;
    const at = (this.armed = this.now() + ASLEEP),
      turn = this.turn;
    const wake = (awake: boolean): void => {
      const now = this.s.review;
      if (turn === this.turn && now?.state === 'ready' && now.awake !== awake) this.put({ review: { ...now, awake } });
    };
    this.later(() => wake(this.now() >= at), ASLEEP);
    this.later(
      () => {
        wake(false);
        if (turn === this.turn && this.s.review?.state === 'ready')
          this.put({ hint: 'This is too old to send. Press Enter to check it again.' });
      },
      Math.max(0, goodUntil(v.reviewed) - this.now()),
    );
  }
  /** Sends what stands in the review, once. */
  confirm(): void {
    const v = this.s.review;
    if (!this.s.open || this.s.step !== 'review' || v?.state !== 'ready' || !v.reviewed) return;
    if (!this.armed || this.now() < this.armed) return this.no('Read it first.');
    if (this.now() >= goodUntil(v.reviewed)) return this.look(v.draft);
    const turn = this.turn;
    this.put({ review: { ...v, state: 'sending', words: 'On its way.', awake: false }, hint: null });
    const end = (o: Outcome): void => {
      if (turn !== this.turn || this.s.review?.state !== 'sending') return;
      const words = o.result === 'accepted' ? this.done(v.reviewed!.draft, o) : o.words;
      if (!this.s.open) {
        this.s = { ...this.s, review: null };
        this.kept = o.result === 'accepted' ? null : this.kept;
        this.host.told?.(words, o.result === 'accepted');
        return;
      }
      this.put({
        review: { ...this.s.review, state: o.result === 'accepted' ? 'done' : o.result, outcome: o, words },
        ...(o.result === 'accepted' ? { text: '' } : {}),
      });
    };
    // A failure on the way says nothing about whether it arrived.
    this.plug
      .send(v.reviewed)
      .then(end, () => end({ result: 'unanswered', words: 'No response yet. It may have gone out, so don’t send it again.' }));
  }

  private done(d: Draft, o: Extract<Outcome, { result: 'accepted' }>): string {
    const by = marketsOf(this.plug).by,
      all = by.get('market' in d && d.market ? d.market : '');
    return answered(d, o, all);
  }

  // ---- one step back
  back(): void {
    const { step, menu, text, review } = this.s;
    // It can't be called back, so the box goes and the product says what came of it.
    if (this.s.working) return this.close();
    if (menu) return menu.text ? this.menuType('') : this.put({ menu: null });
    if (step === 'review' && review) {
      // While it is on its way there is nothing to go back to. After an answer the job is done, or it must not be repeated.
      if (['sending', 'done', 'unanswered'].includes(review.state)) return this.close();
      this.turn++;
      this.put({ step: this.s.ask ? 'ask' : 'list', review: null, hint: null });
      if (!this.s.ask) {
        this.list(text, this.s.rows[this.s.at]?.id ?? null);
        this.put({ select: this.s.select + 1 });
      }
      return;
    }
    if (step === 'ask') {
      this.put({ step: 'list', ask: null, hint: null, select: this.s.select + 1 });
      return this.refresh();
    }
    if (text) {
      const unresolvedSpoken =
        this.alternatives.length > 0 ||
        isSpokenAsk(this.s.rows) ||
        (this.spoken && this.s.rows.some((r) => (r.id === 'line' || r.id === 'spoken:conflict') && !!r.off));
      if (!unresolvedSpoken) this.recent(text);
      this.alternatives = [];
      this.spoken = false;
      return this.list('', null);
    }
    this.close();
  }

  // ---- keys
  /** Every key goes through here. True: it was meant for the box, and the browser must not do its own thing with it. `caret`: the cursor stands at the end of the text. */
  key(e: Key, caret = true): boolean {
    if (!this.s.open || e.isComposing || e.keyCode === 229) return false;
    const mod = !!(e.metaKey || e.ctrlKey),
      alt = !!e.altKey,
      shift = !!e.shiftKey,
      plain = !mod && !alt && !shift,
      once = (f: () => void): true => {
        if (!e.repeat) f();
        return true;
      };
    const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1]?.toLowerCase(),
      char = e.key.length === 1 && e.key <= '~' ? e.key.toLowerCase() : (letter ?? '');
    if (e.key === 'Escape') return once(() => (mod || shift ? this.close() : this.back()));
    if (mod && !alt && !shift && char === 'k') return once(() => this.toggle());
    if (mod && !alt && !shift && char === '[') return once(() => this.back());
    const enter =
      e.key === 'Enter' ? (plain ? 'enter' : mod && !alt && !shift ? 'mod+enter' : alt && !mod && !shift ? 'alt+enter' : 'other') : null;
    const { step, menu, review } = this.s;

    if (step === 'review' && review) {
      if (!enter) return false;
      return once(() => {
        if (review.state === 'ready') {
          if (enter === 'mod+enter') this.confirm();
          else if (review.reviewed && this.now() >= goodUntil(review.reviewed)) this.look(review.draft);
          else if (enter === 'enter') this.no(`${MOD_WORDS} with Enter sends it.`);
        } else if (enter === 'enter' && review.state === 'refused') this.look(review.draft);
        else if (enter === 'enter' && (review.state === 'done' || review.state === 'unanswered')) this.close();
      });
    }
    if (step === 'ask' && this.s.ask) {
      const { at, ask } = this.s.ask;
      if (enter === 'mod+enter') return once(() => this.submit());
      if (enter && ask.grave && at >= ask.fields.length - 1) return once(() => this.no(`${MOD_WORDS} with Enter confirms it.`));
      // Enter goes on to what is still empty; with everything filled in, it is the answer.
      const { values } = this.s.ask,
        open = ask.fields.some((f, i) => i > at && !values[f.id]?.trim());
      if (enter)
        return once(() => (at < ask.fields.length - 1 && enter === 'enter' && (open || ask.grave) ? this.askAt(at + 1) : this.submit()));
      if (e.key === 'Tab' && !mod && !alt && ask.fields.length > 1) {
        this.askAt((at + (shift ? -1 : 1) + ask.fields.length) % ask.fields.length);
        return true;
      }
      return false;
    }
    if (mod && !alt && !shift && char === '.') return once(() => this.repeat());
    if (mod && !alt && !shift && char === 'z' && !menu && !this.s.text) return once(() => this.takeBack());
    // An action's own key works in the list and in the open list of actions.
    const own = `${mod ? 'mod+' : ''}${alt ? 'alt+' : ''}${shift ? 'shift+' : ''}${enter ? 'enter' : char}`;
    const target = menu ? menu.row : this.s.rows[this.s.at],
      keyed = (mod || alt) && (menu ? actsOf(this.seen, menu.row) : this.s.acts).find((a) => a.key === own);
    if (keyed && target) return once(() => this.run(target, keyed.id));
    if (menu) {
      if (enter)
        return once(() => {
          if (enter === 'enter') this.menuRun();
        });
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (plain) this.menuChoose(menu.at + (e.key === 'ArrowDown' ? 1 : -1));
        return true;
      }
      if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && plain && !menu.text) return once(() => this.put({ menu: null }));
      return e.key === 'Tab';
    }
    if (enter)
      return once(() => {
        if (enter === 'enter') {
          if (target) this.run(target);
          else if (isSpokenAsk(this.s.rows)) this.no('Pick one of the choices.');
          else if (this.s.text) this.no('Nothing fits this.');
        }
      });
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const way = e.key === 'ArrowDown' ? 1 : -1;
      if (mod && !alt) this.jump(way);
      else if (alt && !mod) this.move(5 * way);
      else if (!plain) return false;
      else if ((this.recall >= 0 || (way === -1 && !this.s.text && this.s.at <= 0)) && !e.repeat && this.remember(-way)) return true;
      else this.move(way);
      return true;
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      this.move(e.key === 'PageDown' ? 8 : -8);
      return true;
    }
    if (plain && e.key === 'ArrowRight' && caret) return this.s.ghost ? (this.take(), true) : once(() => this.menu());
    if (e.key === 'Tab' && !mod && !alt) return !shift && this.canTake() ? once(() => this.take()) : false;
    // The way a Mac moves in every text field.
    if (e.ctrlKey && !e.metaKey && !alt && !shift && (char === 'n' || char === 'p')) {
      this.move(char === 'n' ? 1 : -1);
      return true;
    }
    return false;
  }
  private canTake(): boolean {
    const { ghost, text, rows, at } = this.s,
      t = rows[at]?.thing;
    if (ghost) return true;
    if (!text.trim()) return false;
    return Boolean(t?.is === 'market' || t?.is === 'position' || t?.is === 'more' || t?.is === 'word' || (t?.is === 'line' && t.fixed));
  }
  /** Tab: writes the grey end of the line, or begins a trade with the chosen market. */
  take(): void {
    const { ghost, text, rows, at } = this.s,
      t = rows[at]?.thing;
    if (ghost) {
      this.alternatives = [];
      this.spoken = false;
      this.list(text + ghost + (/\s$/.test(ghost) ? '' : ' '), null);
    } else if (t?.is === 'market' || t?.is === 'position') this.run(rows[at], t.is === 'market' ? 'long' : 'stop');
    else if (t?.is === 'more' || t?.is === 'word') this.run(rows[at]);
    else if (t?.is === 'line' && t.fixed) {
      this.alternatives = [];
      this.spoken = false;
      this.list(t.fixed, null);
    }
  }
  private remember(way: number): boolean {
    const { recent } = this.mine.kept,
      to = this.recall + way;
    if (to >= recent.length) return this.recall >= 0;
    this.recall = Math.max(-1, to);
    const text = this.recall < 0 ? '' : recent[this.recall]!;
    this.alternatives = [];
    this.spoken = false;
    this.list(text, null);
    this.put({ select: this.s.select + 1 });
    return true;
  }
}

/** True when every row is a competing-transcript choice ("$50 or $15?"), where nothing may be preselected. */
function isSpokenAsk(rows: readonly Row[]): boolean {
  return rows.length > 0 && rows.every((r) => r.thing.is === 'more' && Boolean(r.thing.ask));
}

// Two different amounts can round to the same displayed cents.
function sameCopy(a: Row, b: Row): boolean {
  if (!samePicture(a.picture, b.picture) || a.acts?.[0]?.title !== b.acts?.[0]?.title) return false;
  if (a.id !== 'answer') return true;
  const copy = (r: Row) => r.acts?.find((x) => x.do.to === 'copy')?.do;
  const x = copy(a),
    y = copy(b);
  return (x?.to === 'copy' ? x.text : undefined) === (y?.to === 'copy' ? y.text : undefined);
}

/** The two are farther apart than one part in so many. */
const apart = (was: string, now: string, parts: string): boolean => cmp(mul(abs(sub(now, was)), parts, 'floor'), abs(was)) > 0;
/**
 * Enter would do something else than a moment ago. An offered stop goes with the market, and the review shows its price: under 0.5% it is
 * the same offer, and so is a loss that moved by less than 2%.
 */
function turnedInto(was: Row, now: Row): boolean {
  if (now.means !== was.means || !now.offers !== !was.offers || !now.costs !== !was.costs) return true;
  return (
    (!!now.offers && !!was.offers && apart(was.offers, now.offers, '200')) ||
    (!!now.costs && !!was.costs && apart(was.costs, now.costs, '50'))
  );
}

/** The same row with the figures of now in it, for those who read them from `thing`. Nothing a person reads as text changed. */
function freshen(was: Row, now: Row): Row {
  if (now.thing.is === 'position' || now.thing.is === 'order' || now.thing.is === 'danger' || now.thing.is === 'line')
    was.thing = now.thing;
  if (now.offers) {
    was.offers = now.offers;
    was.costs = now.costs;
    was.acts = now.acts;
  }
  return was;
}

function saveFile(name: string, type: string, text: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([text], { type }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
