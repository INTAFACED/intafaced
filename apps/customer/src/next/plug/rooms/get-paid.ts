/**
 * Getting paid by one link, as its screens see it: what came in, what is sold, who is in, and what this person buys themselves. The shapes are the
 * service's own, so a screen shows what was answered and works nothing out. Every act can be pressed twice: it is still done once.
 */
import type {
  Ahead,
  Arrived,
  Back,
  BackWaits,
  Came,
  Chat,
  Every,
  Group,
  Loose,
  Member,
  Morning,
  MyTrading,
  Needs,
  Offer,
  Page,
  PaidInto,
  Payment,
  PracticeChat,
  Purchase,
  Sale,
  Seat,
  Shop,
  ShopOrder,
  Trading,
  Undone,
} from '@intafaced/get-paid-contract';
import type { Dec, Live, Refused } from '../../plug';

export type {
  PaidInto,
  Ahead,
  Arrived,
  Back,
  Came,
  Chat,
  Every,
  Group,
  Loose,
  Member,
  Morning,
  MyTrading,
  Needs,
  Offer,
  Page,
  Payment,
  PracticeChat,
  Purchase,
  Sale,
  Seat,
  Shop,
  ShopOrder,
  Trading,
  Undone,
};

/** `byItself`: the wallet that is open here sends it without a press, as soon as the sale is final and for as long as the app is open. */
export type BackWaiting = BackWaits & { readonly byItself: boolean };
/** Another wallet of theirs, or of whoever got in, that what they sell is paid into from `counts` on. */
export type IntoWaiting = NonNullable<PaidInto['next']>;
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

/** An order of one of their web shops, paid or not. */
export type WebOrder = ShopOrder & { readonly shop: { readonly id: string; readonly name: string } };
export interface WebPart {
  /** The newest first. */
  readonly orders: Live<{ readonly orders: readonly WebOrder[] }>;
  /** Also those that were disconnected. */
  readonly shops: Live<{ readonly shops: readonly Shop[] }>;
  /** `key` is said once and never again. `address`: of this app, for the settings of their shop. */
  connect(shop: Form & { readonly name: string; readonly site: string }): Promise<
    Done<{ readonly shop: Shop; readonly key: string; readonly address: string }>
  >;
  /** Its key opens nothing from here on. What was ordered before can still be paid. */
  end(shop: string): Promise<Done<Shop>>;
  /** What a WooCommerce shop installs, as the zip that its own upload page takes. */
  plugin(): Promise<{ readonly name: string; readonly type: string; readonly text: Blob }>;
  /** Everything that came in and went back in a month, from links, the till and web shops, and what it comes to. */
  file(month: 'this' | 'last'): Promise<
    Done<{
      readonly name: string;
      readonly type: string;
      readonly text: string;
      readonly got: Dec;
      readonly refunded: Dec;
      readonly net: Dec;
      readonly count: number;
    }>
  >;
}
export interface GetPaidPart {
  /** Who is signed in. Null: nobody. */
  readonly user: { read(): string | null; watch(tell: () => void): () => void };
  /** The wallet that is open here, in lower case. Null: none. */
  readonly wallet: { read(): string | null; watch(tell: () => void): () => void };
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
  /** Their web shops. */
  readonly web: WebPart;
  /** What is being done right now, in words for the button that did it. Null: nothing. */
  readonly doing: Live<string | null>;

  // ---- whoever gets paid
  /** The address to share. For somebody a leader brings along, with what stands in `Member.invite`. */
  urlOf(offer: Pick<Offer, 'code' | 'wallet'>, invite?: string | null): string;
  make(offer: NewOffer): Promise<Done<Offer>>;
  /** A lower price reaches everybody, a higher one only whoever signs from now on. `closed`: nobody new. `ended`: nobody is charged any more. */
  change(
    offer: string,
    to: { readonly amount: Dec } | { readonly state: 'open' | 'closed' | 'ended' } | { readonly group: string },
  ): Promise<Done<Offer>>;
  /** Gives a door through which the leader lets the doorman into their group. The group itself stands in the morning, and says when it is ready. */
  connect(chat: Chat, opened: number): Promise<Done<Group>>;
  /** They come back from letting the doorman into a Discord server, with the code that Discord gave them. */
  arrive(chat: Chat, back: { readonly code: string; readonly state: string }): Promise<Done<Arrived>>;
  /** Members who have paid elsewhere until a day. They are in at once, and charged from then on once they said yes. */
  bring(offer: string, people: readonly { readonly name: string; readonly paidUntil: number }[]): Promise<Done<readonly Member[]>>;
  /** Somebody else came by the link that was meant for this member. They are out, and the right one gets a new link. Not once it was paid for. */
  inviteAgain(offer: string, member: string): Promise<Done<readonly Member[]>>;
  /** Everybody who opens a link of theirs sees what they made or lost with the wallet that is open here. It signs that it is theirs. */
  showTrading(): Promise<Done<MyTrading>>;
  hideTrading(): Promise<Done<MyTrading>>;
  /** Lets them choose which of their wallets is open here. */
  otherWallet(): void;
  /**
   * What they sell is to be paid into the wallet that is open here, which signs that it is theirs. It counts a day later (`PaidInto.next`), and then older
   * links say that they are old.
   */
  payInto(): Promise<Done<PaidInto>>;
  /** Into the wallet that the app gave them again. */
  payIntoOurs(): Promise<Done<PaidInto>>;
  /** The wallet that they are paid into now signs that it agrees, so this one counts at once. */
  agreeInto(next: NonNullable<PaidInto['next']>): Promise<Done<PaidInto>>;
  /** This one never counts. */
  stopInto(next: NonNullable<PaidInto['next']>): Promise<Done<PaidInto>>;
  /** None of their links takes a payment until they say so. */
  pauseLinks(paused: boolean): Promise<Done<PaidInto>>;
  /** Never more than `Came.left`. The same amount of what was left goes back once, on however many devices it is pressed. */
  giveBack(payment: Came, amount: Dec): Promise<Done<Back>>;
  /** What dollars were for that came without a link (`Sale.loose`). Saying it again changes nothing. */
  byHand(code: string, one: Loose, as: 'paid' | 'stray'): Promise<Done<{ readonly payment: string }>>;
  /** One that they signed and their own wallet has to send (`Came.toSend`), where our service can't. However often it is pressed, it goes back once. */
  sendBack(payment: Came): Promise<Done<Back>>;
  /** Takes back one that waits for its sale to be final (`Came.waiting`). Nothing of it has left, and nothing will. */
  cancelBack(payment: Came, back: string): Promise<Done<Back>>;
  /**
   * Where our service can't send refunds: sends what waits for this sale as soon as it can, for as long as the app stays open, in whatever room. Only out of
   * the wallet that the app made, which asks nothing. Asked again for the same sale it goes on as it was. Left out: nothing leaves by itself here.
   */
  follow?(code: string): void;
  /** The refunds that are being sent from here, by `Came.toSend.back`. Nobody has to press for those, and none is on its way before our network has seen it. */
  readonly leaving?: Live<readonly string[]>;
  /** The refunds that a wallet they brought was asked to send by itself, and its name. Nothing here takes such a question back, so only a no in that wallet stops it. */
  readonly inWallet?: Live<readonly { readonly back: string; readonly name: string }[]>;
  /** Whether what goes back of it leaves by itself: our service sends it, or this app does (`follow`). Otherwise their own wallet is asked once more when it can go. */
  leavesByItself?(payment: Came): boolean;

  /** The receipt as a file (base64), once the payment is final. `sold`: a payment that came. `bought`: a purchase of theirs. Both give the same bytes. */
  receipt(of: { readonly sold: string } | { readonly bought: string }): Promise<Done<{ readonly name: string; readonly pdf: string }>>;

  // ---- whoever buys
  /** The place that their leader keeps for them, with the day of its first payment. Nothing is signed, and nobody is in by it. */
  place(page: Page, how: { readonly opened: number; readonly invite: string }): Promise<Done<Purchase>>;
  /**
   * `months`: so many are signed now, one payment for each. Nothing but the first leaves the wallet before its day. `begins`: with `invite`, the day of
   * the first payment as it stood on the screen, in milliseconds. If it is another one by now, nothing is signed.
   */
  buy(
    page: Page,
    /** `six`: what the seller read to them of the address, for a large sum or a link without it (`asksSix`). */
    how: { readonly months: number; readonly opened: number; readonly six?: string } & (
      { readonly invite?: undefined } | { readonly invite: string; readonly begins: number }
    ),
  ): Promise<Done<Purchase>>;
  /** Signs more months, or the lower price. */
  renew(purchase: Purchase, months: number): Promise<Done<Purchase>>;
  /** From the press on nothing more is sent. Whoever then signs it too has it from the network itself. */
  stop(purchase: Purchase): Promise<Done<Purchase | null>>;
  /** After they left the group: they stay a member all the same. */
  stay(purchase: Purchase): Promise<Done<Purchase>>;
  /** Another account of the chat gets in, while nobody is in with this place. */
  newDoor(purchase: Purchase): Promise<Done<Purchase>>;

  // ---- where the money isn't real
  readonly practice: {
    /** The chat with the doorman in it, as this browser's own made-up person sees it. `door`: `Group.door`, `Group.channelDoor` or `Seat.door`. */
    chat(door: string, act: PracticeAct): Promise<Done<PracticeChat & { readonly says?: string }>>;
    /** Made-up people come by the link of this offer and buy. */
    people(offer: string): Promise<Done<number>>;
    dollars(amount?: Dec): Promise<Done<Dec>>;
  };
}
