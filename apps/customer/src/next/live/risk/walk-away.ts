/** Loaded only for the 24-hour answer, including the reads that the summary never needs. */
import type { Walk } from '../../plug/waits';
import type { Get } from '../store';
import type { Around } from './dangers';
import { reading } from './own';
import { walkOf } from './walk';

export function check(get: Get, about: Around): Walk | undefined {
  const own = reading(get, about);
  return own ? walkOf(own) : undefined;
}
