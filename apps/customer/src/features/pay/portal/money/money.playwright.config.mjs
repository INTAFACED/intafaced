import base from '../portal.playwright.config.mjs';

export default {
  ...base,
  testMatch: 'money.pw.mjs',
  outputDir: process.env.PORTAL_PW_OUT ?? '/tmp/intafaced-money-browser-results',
  webServer: { ...base.webServer, cwd: new URL('../../../../../../..', import.meta.url).pathname },
};
