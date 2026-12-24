import { ASKING, FROM_A_LINK, remembersNext } from './app/front';

// A dev server has no head script to put the mark on the page.
const asking = import.meta.env.DEV
  ? remembersNext() && !FROM_A_LINK.test(location.pathname)
  : document.documentElement.hasAttribute(ASKING);
// reportError, so that a front that can't load ends Home's drawn frame the way a missing script does (app/boot.ts)
void (asking ? import('./app/next-door').then((door) => door.askForNext()) : import('./app/old-front')).catch(reportError);
