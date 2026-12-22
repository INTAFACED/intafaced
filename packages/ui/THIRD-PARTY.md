# Third-party visual assets in `@intafaced/ui`

Every static asset served from `/coins/` (`packages/ui/assets/coins/`) is listed in `src/components/coins/manifest.json` with its source path and licence. No unlicensed repository (`nvstly/icons`, `davidepalazzo/ticker-logos`) is vendored, no third-party CDN is hot-linked at runtime, and zero `<text>` monogram SVGs are permitted.

| Source                                                                        | Licence            | Count | Asset scope                                                                                                                              |
| ----------------------------------------------------------------------------- | ------------------ | ----: | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [0xa3k5/web3icons](https://github.com/0xa3k5/web3icons)                       | MIT                |   140 | Branded & network crypto SVGs                                                                                                            |
| [trustwallet/assets](https://github.com/trustwallet/assets)                   | MIT                |    52 | Verified contract/native crypto logos (converted to 96×96 WebP)                                                                          |
| [HatScripts/circle-flags](https://github.com/HatScripts/circle-flags)         | MIT                |     1 | Circular geometric FX currency flags (EUR, GBP, JPY, CHF, USD)                                                                           |
| [spothq/cryptocurrency-icons](https://github.com/spothq/cryptocurrency-icons) | CC0-1.0            |    12 | Additional crypto SVGs                                                                                                                   |
| INTAFACED original                                                            | INTAFACED-original |     9 | `IFC` brand mark + 8 geometric commodity/metal emblems (`GOLD`, `SILVER`, `COPPER`, `PLATINUM`, `PALLADIUM`, `BRENTOIL`, `CL`, `NATGAS`) |

Uncovered `xyz:` equities/indices (149) and long-tail Hyperliquid-only tokens (26 perps) fall back honestly via `data-fallback="lettered"` until a licensed commercial equity-logo feed (e.g. Logo.dev / Brandfetch) is added during launch prep.

## Typefaces cut for this package

| File                                     | Source                                                                      | Licence | Made by                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `src/lit/fonts/desk-inter.woff2`         | [Inter 4.1](https://github.com/rsms/inter/releases/tag/v4.1)                | OFL-1.1 | `scripts/desk-face.py`: tabular figures and ss03 always on, for the desk and its charts |
| `src/lit/fonts/volt-symbols.woff2`       | [Inter 4.1](https://github.com/rsms/inter/releases/tag/v4.1)                | OFL-1.1 | `scripts/symbol-fonts.py`                                                               |
| `src/lit/fonts/volt-symbols-small.woff2` | [JetBrains Mono 2.304](https://github.com/JetBrains/JetBrainsMono/releases) | OFL-1.1 | `scripts/symbol-fonts.py`                                                               |

The licence text of Inter is `apps/customer/public/assets/Inter-LICENSE.txt`, served with the app.
