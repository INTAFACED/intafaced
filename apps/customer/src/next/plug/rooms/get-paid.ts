/**
 * Getting paid by one link, as its screens see it: what came in, what is sold, who is in, and what this person buys themselves. The shapes are the
 * service's own, so a screen shows what was answered and works nothing out. Every act can be pressed twice: it is still done once.
 */
import type {
  Ahead,
  Back,
  Came,
  Chat,
  Every,
  Group,
  Member,
  Morning,
  Needs,
  Offer,
  Page,
  Payment,
  PracticeChat,
  Purchase,
  Sale,
  Seat,
} from '@intafaced/get-paid-contract';
import type { Dec, Live, Refused } from '../../plug';

export type { Ahead, Back, Came, Chat, Every, Group, Member, Morning, Needs, Offer, Page, Payment, PracticeChat, Purchase, Sale, Seat };

export type Done<T> = { readonly done: T } | Refused;
/** `opened`: when the form was opened. The same form sent again, whatever happened to the answer, is the same link. */
interface Form {
  readonly opened: number;
}
export type NewOffer = Form & { readonly title: string; readonly amount: Dec } & (
    | { readonly kind: 'once' }
    /** At a till: paid once, by whoever is there, within minutes. `shop`: the name over the door, where it isn't their own. */
    | { readonly kind: 'sale'; readonly shop?: string }
    | { readonly kind: 'member'; readonly every: Every; readonly freeDays?: number; readonly group?: string }
    | {
        readonly kind: 'invoice';
        readonly to: string;
        /** They come to `amount`, to the last cent. */
        readonly lines: readonly { readonly words: string; readonly count: number; readonly each: Dec }[];
        readonly dueAt: number;
      }
  );
export type PracticeAct =
  'look' | 'open' | 'open_channel' | 'join' | 'leave' | 'remove_doorman' | 'let_doorman_back' | 'slow' | 'wait' | 'lost' | 'well';

export interface GetPaidPart {
  /** Who is signed in. Null: nobody. */
  readonly user: { read(): string | null; watch(tell: () => void): () => void };
  /** What came in since yesterday, what needs them, what they sell and what they buy. Read again every few seconds while somebody looks. */
  readonly morning: Live<Morning>;
  /** Who is in one of their offers, or paid it. */
  members(offer: string): Live<readonly Member[]>;
  /** One of their links by its code, with every payment of it, however long ago. */
  sale(code: string): Live<Sale>;
  /** What a link opens, for whoever buys with their account (`/my/get-paid/buy-<code>`). */
  page(code: string): Live<Page>;
  /** The same, asked now. For whoever decides by it once and doesn't keep looking: the price can have changed since it was last read. */
  freshPage(code: string): Promise<Done<Page>>;
  /** What is being done right now, in words for the button that did it. Null: nothing. */
  readonly doing: Live<string | null>;

  // ---- whoever gets paid
  /** The address to share. For somebody a leader brings along, with what stands in `Member.invite`. */
  urlOf(code: string, invite?: string | null): string;
  make(offer: NewOffer): Promise<Done<Offer>>;
  /** A lower price reaches everybody, a higher one only whoever signs from now on. `closed`: nobody new. `ended`: nobody is charged any more. */
  change(
    offer: string,
    to: { readonly amount: Dec } | { readonly state: 'open' | 'closed' | 'ended' } | { readonly group: string },
  ): Promise<Done<Offer>>;
  /** Gives a door through which the leader lets the doorman into their group. The group itself stands in the morning, and says when it is ready. */
  connect(chat: Chat, opened: number): Promise<Done<Group>>;
  /** Members who have paid elsewhere until a day. They are in at once, and charged from then on once they said yes. */
  bring(offer: string, people: readonly { readonly name: string; readonly paidUntil: number }[]): Promise<Done<readonly Member[]>>;
  /** `payment`: `Came.id`. Never more than `Came.left`. */
  giveBack(payment: Came, amount: Dec, opened: number): Promise<Done<Back>>;

  // ---- whoever buys
  /** `months`: so many are signed now, one payment for each. Nothing but the first leaves the wallet before its day. */
  buy(page: Page, how: { readonly months: number; readonly opened: number; readonly invite?: string }): Promise<Done<Purchase>>;
  /** Signs more months, or the lower price. */
  renew(purchase: Purchase, months: number): Promise<Done<Purchase>>;
  /** From the press on nothing more is sent. Whoever then signs it too has it from the network itself. */
  stop(purchase: Purchase): Promise<Done<Purchase | null>>;
  /** After they left the group: they stay a member all the same. */
  stay(purchase: Purchase): Promise<Done<Purchase>>;

  // ---- where the money isn't real
  readonly practice: {
    /** The chat with the doorman in it, as this browser's own made-up person sees it. `door`: `Group.door`, `Group.channelDoor` or `Seat.door`. */
    chat(door: string, act: PracticeAct): Promise<Done<PracticeChat>>;
    /** Made-up people come by the link of this offer and buy. */
    people(offer: string): Promise<Done<number>>;
    dollars(amount?: Dec): Promise<Done<Dec>>;
  };
}
