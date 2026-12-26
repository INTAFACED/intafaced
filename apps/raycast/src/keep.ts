/**
 * What stays on this computer: one public address, and which programs on that account the person said they know. Nothing secret, ever. What
 * the next look needs of the last one is in `notes.ts`.
 */
import { LocalStorage } from '@raycast/api';
import { readPasted } from '../../customer/src/next/night/address';
import { forgetNotes } from './notes';

const ADDRESS = 'address';
const KNOWN = 'known';

export interface Kept {
  readonly address: string;
  readonly known: readonly string[];
}

/** Null: nobody gave one yet. What was changed from outside until it is no address counts as none. */
export async function kept(): Promise<Kept | null> {
  const [address, known] = await Promise.all([LocalStorage.getItem<string>(ADDRESS), LocalStorage.getItem<string>(KNOWN)]);
  const read = readPasted(address ?? '');
  if (!('address' in read)) return null;
  return { address: read.address, known: known?.split('\n').filter(Boolean) ?? [] };
}

/** Takes only what is an address: a private key pasted by mistake is refused before anything is written. The words say why. */
export async function keepAddress(text: string): Promise<string | null> {
  const read = readPasted(text);
  if (!('address' in read)) return read.words;
  // Another account has other programs, and nobody has said a word about those.
  await LocalStorage.removeItem(KNOWN);
  await forgetNotes();
  await LocalStorage.setItem(ADDRESS, read.address);
  return null;
}

export const keepKnown = (ids: readonly string[]): Promise<void> => LocalStorage.setItem(KNOWN, ids.join('\n'));

export async function forget(): Promise<void> {
  await LocalStorage.removeItem(ADDRESS);
  await LocalStorage.removeItem(KNOWN);
  await forgetNotes();
}
