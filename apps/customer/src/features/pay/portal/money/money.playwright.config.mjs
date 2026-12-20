import base from '../portal.playwright.config.mjs';
import { fileURLToPath } from 'node:url';

export default {
  ...base,
  testMatch: 'money.pw.mjs',
  outputDir: process.env.PORTAL_PW_OUT ?? '/tmp/intafaced-money-browser-results',
  webServer: { ...base.webServer, cwd: fileURLToPath(new URL('../../../../../../..', import.meta.url)) },
};
