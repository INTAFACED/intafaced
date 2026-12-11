# Outreach local preview

`pnpm preview:outreach` serves the investor questionnaire (http://localhost:4400/invest) and the founder CRM (http://localhost:4401/crm; any email and password, code `123456`) from one in-memory test store (`fixture.mjs`). Nothing is saved, emailed or deployed.

- `--lan` also serves the questionnaire to phones on the same Wi-Fi; after editing source, pass `--rebuild`. The founder console never goes on the LAN: it refuses plain-HTTP origins other than localhost and its sign-in cookie needs HTTPS.
- `node tooling/preview/outreach/click-through.browser.mjs [dir]` checks a running preview end to end.
