import { cameBack } from './app/came-back';
import { ASKING, remembersNext } from './app/front';
import { inNext } from './app/next-paths';

cameBack.start();
// A dev server has no head script to put the mark on the page.
const asking = import.meta.env.DEV ? remembersNext() && inNext(location.pathname) : document.documentElement.hasAttribute(ASKING);
// reportError, so that a front that can't load ends Home's drawn frame the way a missing script does (app/boot.ts)
void (asking ? import('./app/next-door').then((door) => door.askForNext()) : import('./app/old-front')).catch(reportError);
