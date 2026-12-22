import { chosenFront, dropFrontFromAddress } from './app/front';

const next = chosenFront() === 'next';
dropFrontFromAddress();
// reportError, so that a front that can't load ends Home's drawn frame the way a missing script does (app/boot.ts)
void (next ? import('./next/boot') : import('./app/old-front')).catch(reportError);
