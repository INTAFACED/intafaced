/** Every country somebody can live in, with its provinces where our service has to know which one. */
import { countryOptions, homeCountry, subdivisionOptions } from '../../../features/public/plain';
import type { Door } from '../../plug/person';

export type Countries = Extract<Door, { at: 'about you' }>['countries'];
let made: Countries | null = null;
export const countries = (): Countries =>
  (made ??= countryOptions('en').map(({ code, name }) => {
    const provinces = subdivisionOptions(code);
    return { code, name, ...(provinces.length > 0 ? { provinces } : {}) };
  }));
/** Where this device's clock stands, when only one country has it. A guess that the person sees and can change. */
export const homeOf = (list: Countries): string | null => homeCountry(list.map(({ code }) => code)) || null;
