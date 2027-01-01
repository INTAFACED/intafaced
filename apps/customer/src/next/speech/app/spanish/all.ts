/** All of it. A text that stands in two of these files says the same in both (`spanish.test.tsx`). */
import desk from './desk.ts';
import door from './door.ts';
import laptop from './laptop.ts';
import orders from './orders.ts';
import path from './path.ts';
import phone from './phone.ts';
import shared from './shared.ts';

export const ALL: Readonly<Record<string, string>> = { ...desk, ...door, ...laptop, ...orders, ...path, ...phone, ...shared };
