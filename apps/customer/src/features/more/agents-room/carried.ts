export type AccountAsk = { cap: string; fund: string };

let words = '';
let account: AccountAsk | null = null;

export const carriedWords = () => words;
export function carryWords(next: string) {
  words = next;
}
export const carriedAccount = () => account;
export function carryAccount(next: AccountAsk | null) {
  account = next;
}
