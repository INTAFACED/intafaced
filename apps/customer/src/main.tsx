import './planted';
import { cameBack } from './app/came-back';
import { stopped } from './app/stopped';

cameBack.start();
// The file that says that something is missing is here already: it can't be missing itself.
void import('./app/next-door').then((door) => door.openTheApp()).catch(stopped);
