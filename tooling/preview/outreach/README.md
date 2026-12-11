# Outreach local preview

`pnpm preview:outreach` serves the investor questionnaire (http://localhost:4400/invest) and the founder CRM (http://localhost:4401/crm). Sign in to the CRM with any email and password, and code `123456`. The questionnaire uses port 4400 and the CRM uses port 4401. Both use test data from one in-memory store (`fixture.mjs`). Nothing is saved, emailed or deployed.

- `--lan` also serves the questionnaire to phones on the same Wi-Fi. The founder console stays on this Mac.
- After editing source locally, pass `--rebuild`.
- Only the CRM tab is backed by the test store; other console pages show their "unavailable" states.
- `node tooling/preview/outreach/click-through.browser.mjs [dir]` checks a running preview end to end.
