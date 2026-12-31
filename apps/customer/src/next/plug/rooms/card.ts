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
export interface CardPart {
  owner: { read(): string | null; watch(fn: () => void): () => void };
  list(): Promise<readonly PocketCard[]>;
  issue(draft: NewCard): Promise<string>;
  change(cardId: string, status: 'active' | 'closed' | 'frozen'): Promise<void>;
  finish(metal: Metal): Promise<string | null>;
  notices(id: string): Promise<readonly CardNotice[]>;
}
