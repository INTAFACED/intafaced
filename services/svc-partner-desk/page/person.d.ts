export interface Wallet {
  readonly own: boolean;
  readonly slot: string;
  readonly side: string;
  readonly address: string;
}
type Ask = (what: { readonly title: string }) => Promise<unknown>;
type Side = 'leader' | 'member';
export const store: { get(key: string): unknown; set(key: string, value: unknown): void; remove(key: string): void };
export const person: { readonly wallet: Wallet | null };
export const onOver: (listen: () => void) => unknown;
export function slotOf(side: Side, deskId: string | null): string;
export function lyingHere(side: Side, deskId: string | null): string | null;
export function isIn(deskId: string | null): void;
export function madeWallet(slot: string, ask: Ask): Wallet;
export function signIn(wallet: Wallet): Promise<void>;
export function comeBack(side: Side, deskId: string | null, ask: Ask): Promise<boolean>;
export function signOut(): Promise<void>;
