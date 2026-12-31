import { MONEY_LAWS } from '@intafaced/money-contract/laws';
import { afterAll, beforeAll, it } from 'vitest';
import { Service } from './support/world.js';

let service: Service;
beforeAll(async () => {
  service = await Service.start();
});
afterAll(() => service?.stop());

it.each(MONEY_LAWS)('%s', async (_name, law) => law(service));
