import { cameBack } from './app/came-back';
import { siteDataAvailable, stopped } from './app/stopped';

cameBack.start();
// The file that says that something is missing is here already: it can't be missing itself.
if (siteDataAvailable()) void import('./app/next-door').then((door) => door.openTheApp()).catch(stopped);
