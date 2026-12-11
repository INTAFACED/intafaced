import { AsyncLocalStorage } from 'node:async_hooks';

export const journeyRead = new AsyncLocalStorage<true>();

export const JOURNEY_READ_HEADER = 'x-hl-journey-read';

export const isJourneyRead = (): boolean => journeyRead.getStore() === true;
