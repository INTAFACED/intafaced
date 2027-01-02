import { cameBack } from './app/came-back';
import { siteDataAvailable, stopped } from './app/stopped';

cameBack.start();
// The file that says that something is missing is here already: it can't be missing itself.
if (siteDataAvailable()) void import('./app/next-door').then((door) => door.openTheApp()).catch(stopped);

// PLANTED for one run of the Bombadil check, and gone in the next commit: every press breaks, so that the check has something to compare with main.
document.addEventListener('click', () =>
  setTimeout(() => {
    throw new Error('planted for the comparison');
  }, 500),
);
