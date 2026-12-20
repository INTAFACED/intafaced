import { VenueRefusalError, type UserVenue } from '@intafaced/venue-contracts';
import { requestLane, type RequestLane } from './venue-lane.js';

type Step = 'prepare' | 'submit';

export function watchedVenue(connect: () => Promise<UserVenue>) {
  const asked: { readonly step: Step; readonly lane: RequestLane | null }[] = [];
  let down: Step | null = null;
  return {
    asked,
    downOnceAt(step: Step) {
      asked.length = 0;
      down = step;
    },
    connect: async (): Promise<UserVenue> => {
      const inner = await connect();
      return new Proxy(inner, {
        get(target, prop) {
          const value: unknown = Reflect.get(target, prop, target);
          if (typeof value !== 'function') return value;
          if (prop !== 'prepare' && prop !== 'submit') return value.bind(target);
          return async (...args: unknown[]) => {
            asked.push({ step: prop, lane: requestLane() });
            if (down === prop) {
              down = null;
              throw new VenueRefusalError({ venueId: target.venue.id, code: 'venue_down', detail: 'TEST: the venue could not be asked' });
            }
            return Reflect.apply(value, target, args);
          };
        },
      });
    },
  };
}
