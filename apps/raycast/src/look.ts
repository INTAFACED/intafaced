/** The one way to an account. Null: this version can't read one yet, and every screen says so. */
import type { Reading } from '../../customer/src/next/night';

/** One look at a public account. It refuses when a part of it never came, and never fills a gap. */
export type Look = (address: string) => Promise<Reading>;

export const look: Look | null = null;
