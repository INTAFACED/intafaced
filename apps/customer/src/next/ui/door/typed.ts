/**
 * What somebody typed at the door, so that closing the sheet or turning to its other page loses none of it. It lives in this tab's memory only, never
 * holds a password, and is gone as soon as they are in.
 */
export interface AboutTyped {
  /** Whose answers these are. Another address begins empty. */ email: string;
  legalName: string;
  born: string;
  nationality: string;
  country: string;
  province: string;
  usPerson: boolean | null;
}
export const typed: { /** The address, number or handle. */ name: string; about: AboutTyped | null } = { name: '', about: null };
export function forgetTyped(): void {
  typed.name = '';
  typed.about = null;
}
