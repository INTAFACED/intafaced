# @intafaced/i18n

- No user-facing string is inlined: if a human reads it, it has a key in `src/catalog.ts`. Developer-facing text (thrown errors, logs, comments) is never keyed.
- A plural message is a `PluralMessage`, never `n === 1 ? a : b`.
- Adding a language is an owner decision with a content cost: a human writes and someone competent reviews the money copy. A machine-written file is allowed only with `"provenance": "machine"`, so it is never shown as reviewed. Steps: add a row to `SUPPORTED_LOCALES` in `src/locales.ts` (`rtl: true` for Arabic-, Hebrew-, Persian- and Urdu-script languages), add `src/locales/<code>.json`, run `pnpm --filter @intafaced/i18n locales`.
- A locale with no catalog serves English and reports `no-catalog` and `untranslated`. Put `renderedLocale` and `dir` from `createTranslator` on the payload, not the requested locale: an English string stamped `ar` makes a renderer mirror the layout around left-to-right words.
- Prod never throws on a missing key and never renders blank. The gate that stops a dotted key reaching a user is svc-notify's test "has a catalog entry for every title and body key the consumers use".
- Money is never a float: `formatMoney` takes a decimal string and works on digits (the ledger carries 18 places). A test asserts the source has no `Number(`, `parseFloat(` or `parseInt(` outside comments. Do not hand `Intl` a string: Safari before 15.4 converts it to a float, and the iOS web view floor is 14.
- `@intafaced/i18n/fixtures` is for harnesses, the kit gallery and the look gate, never a screen; `fixtures.test.ts` fails if shipped source imports it.
- Copy in this package names only _Identity Blueprint_, _Sovereign Intelligence_ and _Neural Engine_, never a third-party system (Doctrine §0.7).
