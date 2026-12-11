# @intafaced/i18n

- Adding a language is an owner decision with a content cost: a human writes and someone competent reviews the money copy; a machine-written file needs `"provenance": "machine"`.
- Put `renderedLocale` and `dir` from `createTranslator` on the payload, not the requested locale: an English string stamped `ar` mirrors the layout around left-to-right words.
- Do not hand `Intl` a money string: Safari before 15.4 converts it to a float, and the iOS web view floor is 14.
- Copy in this package names only _Identity Blueprint_, _Sovereign Intelligence_ and _Neural Engine_, never a third-party system (Doctrine §0.7).
