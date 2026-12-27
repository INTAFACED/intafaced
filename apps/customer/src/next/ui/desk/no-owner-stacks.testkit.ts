/**
 * Import this first in a test that draws. React's development build takes a stack trace for every element it makes, up to 10,000 a second, which
 * was about a third of the time of the desk's tests. All it is for is the line in React's own warnings that says where an element was made. Here
 * React believes that it took enough of them, as it does by itself after those 10,000. What is drawn and asserted stays the same.
 */
import * as React from 'react';

/** External: React's own count, which its renderer sets back to zero every second. */
const inside = Object.entries(React).find(([name]) => name.startsWith('__CLIENT_INTERNALS'))?.[1] as unknown as object | undefined;
if (inside && 'recentlyCreatedOwnerStacks' in inside)
  Object.defineProperty(inside, 'recentlyCreatedOwnerStacks', { configurable: true, get: () => 1e4, set: () => undefined });
