import { readFileSync } from 'node:fs';
import { rooms } from '../../src/app/navigation.ts';
import { betaRoomList } from '../../src/app/beta-volt.ts';

/** The hosted beta's rooms list, as vite.config.ts `betaVoltDefine` makes it for the beta's build. */
export const betaScreens = JSON.parse(readFileSync(new URL('../../src/app/beta-screens.json', import.meta.url), 'utf8'));
export const BETA = betaRoomList(betaScreens.rooms, rooms);

/** Runs the app as the hosted beta's build: the beta's rooms list is defined before any of the app's code runs. */
export async function asBeta(context) {
  await context.addInitScript((list) => {
    window.__BETA_VOLT_ROOMS__ = list;
  }, BETA);
}
