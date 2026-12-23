#!/usr/bin/env node
import { moneyMode } from './test-banner.mjs';

let money;
try {
  money = moneyMode(process.env);
} catch (error) {
  console.error(`customer deployment: ${error.message}`);
  process.exit(1);
}
console.log(`customer deployment: same-origin API/WS; ${money === 'real' ? 'real money, no TEST banner' : 'test money, TEST banner on'}`);
