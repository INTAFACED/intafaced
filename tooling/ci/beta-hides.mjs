#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { tsImport } from 'tsx/esm/api';

const paths = JSON.parse(readFileSync(0, 'utf8'));
if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) throw new Error('stdin must be a JSON list of paths');
const { rooms: shown } = JSON.parse(readFileSync(new URL('../../apps/customer/src/app/beta-screens.json', import.meta.url), 'utf8'));
const { betaRoomList, betaHides } = await tsImport('../../apps/customer/src/app/beta-volt.ts', import.meta.url);
const { rooms } = await tsImport('../../apps/customer/src/app/navigation.ts', import.meta.url);
const { betaOffFeatureFor } = await tsImport('../../apps/customer/src/app/feature-registry.ts', import.meta.url);
const list = betaRoomList(shown, rooms);
if (!list.length) throw new Error('the beta room list is empty');
globalThis.__BETA_VOLT_ROOMS__ = list;
const EVERY_NEED = { business: true, venue: true, staking: true, vaults: true };
const { rooms: held } = JSON.parse(readFileSync(new URL('./beta-proof-held.json', import.meta.url), 'utf8'));
const heldSet = new Set(held);
const heldList = list.map(([route, shown]) => [route, shown && !heldSet.has(route)]);
const hidden = paths.filter((path) => betaHides(path, heldList) || betaOffFeatureFor(path, EVERY_NEED) !== undefined);
process.stdout.write(`${JSON.stringify({ hidden, rooms: list.length, hiddenRooms: heldList.filter(([, on]) => !on).length })}\n`);
