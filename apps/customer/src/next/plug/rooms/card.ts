export type Metal = 'dragon' | 'tiger' | 'wolf';
export interface PocketCard {
  id: string;
  panTail: string;
  status: 'active' | 'frozen' | 'closed' | 'inactive';
  perAuthorizationLimit: string;
  assetId: string;
  purpose?: string | null | undefined;
  onlyMerchant?: string | null | undefined;
  onlyCategory?: string | null | undefined;
  designId: string | null;
  replacesCardId: string | null;
  replacedByCardId: string | null;
}
export interface CardNotice {
  description:string;
  state:'approved'|'collected'|'refused'|'returned'|'released'|'checking'|'review'|'disputed'|'won'|'lost';
  repair:'unfreeze'|'limit'|'fund'|'none';
  id: string;
  purchase: string;
  kind: string;
  at: string;
  merchant: string | null;
  reason: string | null;
  minor: string;
  held: string;
  charged: string;
  returned: string;
  review: string;
  disputed: string;
  deadline: string;
  received: boolean;
  approved: boolean | null;
}
export interface NewCard {
  cardId: string;
  perAuthorizationLimit: string;
  purpose: string;
  designId: Metal;
  onlyMerchant?: string;
  onlyCategory?: string;
  replacesCardId?: string;
}
export interface CardSettings {
  purpose:string;
  perAuthorizationLimit:string;
  onlyMerchant:string|null;
  onlyCategory:string|null;
}
export interface CardReport {
  /** Decimal USDC. available is the most the next purchase can take. */
  available:string|null;
  spending:string|null;
  held:string|null;
  limit:string;
  why:string;
  notices:CardNotice[];
}
export type SampleAction='read'|'order'|'send'|'receive'|'activate';
export type Collection={state:'none'|'making'|'sent'|'delivered'|'active'|'locked';left:number};
export type SampleState='none'|'ordered'|'sent'|'delivered'|'activated';
export type TestTill='cafe'|'market';
type TapState='idle'|'pending'|'paid'|'refused';
export interface OfflineBalance {
  simulated:true;
  available:string;
  held:string;
  paid:string;
  cafe:TapState;
  market:TapState;
}
export interface TestPhoneBill {
  simulated:true;
  id:string;
  minor:string;
  state:'waiting'|'accepted'|'declined';
  left:string;
}
export type WalletCardView = import('@intafaced/personal-pay-contract').WalletCardView;
export interface WalletCard {
  readonly first: boolean;
  read(): Promise<WalletCardView>;
  change(view: WalletCardView, settings: {perPayment: string; perDay: string; frozen: boolean}): Promise<WalletCardView>;
}
export type HeldCards = import('@intafaced/personal-pay-contract').HeldCards;
export type HeldCard = HeldCards['cards'][number];
/** Somebody else's, that they may pay with. Nothing of its owner's is in it but the name. */
export type LentCard = HeldCards['lent'][number];
/** A payment above the limit of a card that they shared, waiting for their yes. */
export type CardAsk = HeldCards['asks'][number];
/** Whom a typed name means, and whether it meant somebody else before. */
export type Sharer = import('@intafaced/personal-pay-contract').PeopleWallet;
/** Cards beside the everyday one that pay from the same wallet. */
export interface MoreCards {
  read(): Promise<HeldCards>;
  /** For one purchase. The same `slot` again is the same card, also after an answer that never came. */
  once(card: {slot: string; name: string; limit: string}): Promise<HeldCards>;
  end(id: string): Promise<HeldCards>;
  /** Where the wallet still lets shared cards take its dollars though none is open (`stays`). One signature takes that away. */
  endLeave(): Promise<HeldCards>;
  find(name: string): Promise<Sharer>;
  /** `limit` is for any 24 hours. What is above it waits for a yes of theirs. The same `slot` again is the same card. */
  share(card: {slot: string; name: string; limit: string; to: Sharer}): Promise<HeldCards>;
  /** The first answer counts. No answer is a no. */
  answer(ask: CardAsk, yes: boolean): Promise<HeldCards>;
  /** They signed a yes to it, and no answer came. It counts in their day already, so the limit doesn't stand in its way. */
  signed(ask: CardAsk): boolean;
}
export interface CardPart {
  walletCard?: WalletCard;
  moreCards?: MoreCards;
  readonly approved: import('../../plug').Live<readonly { id: string; to: string; amount: string; since: string }[]>;
  passPrice?():string;
  shopPass?(cardId:string,action:'open'|'pay'|'back'|'read'):Promise<import('./pay.ts').TillBill>;
  collection?(cardId:string,action:'metalRead'|'metalOrder'|'metalActivate',proof?:string):Promise<Collection>;
  sample(cardId:string,action:SampleAction):Promise<SampleState>;
  /** Isolated exercises with 20 test dollars each. No NFC and no access to Spending. */
  offline():{
    snapshot():OfflineBalance;
    reserve(minor:string):OfflineBalance;
    tap(till:TestTill):OfflineBalance;
    reconnect(till:TestTill):OfflineBalance;
  };
  phone():{
    freeze(value:boolean):void;
    request(id:string,minor:string):TestPhoneBill;
    present(id:string,minor:string):TestPhoneBill;
    view(id:string):TestPhoneBill;
  };
  tillReady(): Promise<boolean>;
  trial(): {shop:string;minor:string};
  tryOut(cardId:string,medium?:'metal'): Promise<void>;
  first(): Promise<string>;
  settings(card:PocketCard,next:CardSettings):Promise<void>;
  report(cardId:string):Promise<CardReport>;
  categories:readonly {name:string;code:string}[];
  owner: { read(): string | null; watch(fn: () => void): () => void };
  list(): Promise<readonly PocketCard[]>;
  issue(draft: NewCard): Promise<string>;
  change(cardId: string, status: 'active' | 'closed' | 'frozen'): Promise<void>;
  finish(metal: Metal): Promise<string | null>;
  notices(id: string): Promise<readonly CardNotice[]>;
}
