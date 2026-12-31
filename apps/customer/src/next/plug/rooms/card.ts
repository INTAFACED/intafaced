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
export interface CardPart {
  tillReady(): Promise<boolean>;
  tryOut(cardId:string): Promise<void>;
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
