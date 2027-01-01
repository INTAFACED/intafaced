/** All of it. A text that stands in two of these files says the same in both (`spanish.test.tsx`). */
import account from './account.ts';
import boxes from './boxes.ts';
import desk from './desk.ts';
import door from './door.ts';
import drawn from './drawn.ts';
import follow from './follow.ts';
import lab from './lab.ts';
import laptop from './laptop.ts';
import money from './money.ts';
import orders from './orders.ts';
import path from './path.ts';
import phone from './phone.ts';
import screens from './screens.ts';
import search from './search.ts';
import sent from './sent.ts';
import shared from './shared.ts';
import wallet from './wallet.ts';

export const ALL: Readonly<Record<string, string>> = {
  ...account,
  ...boxes,
  ...desk,
  ...door,
  ...drawn,
  ...follow,
  ...lab,
  ...laptop,
  ...money,
  ...orders,
  ...path,
  ...phone,
  ...screens,
  ...search,
  ...sent,
  ...shared,
  ...wallet,
};
