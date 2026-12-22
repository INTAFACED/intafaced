import { commandParts } from './command.js';
import { desk } from './desk.js';
import { desktop } from './desktop.js';
import { phone } from './phone.js';
import type { ProductSet } from './shape.js';

export const productNames = ['phone', 'desk', 'desktop'] as const;
export type Product = (typeof productNames)[number];

export const products: Readonly<Record<Product, ProductSet>> = {
  phone,
  desk: { ...desk, parts: [...desk.parts, ...commandParts] },
  desktop: { ...desktop, parts: [...desktop.parts, ...commandParts] },
};
