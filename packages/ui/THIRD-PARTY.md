# Third-party visual assets in `@intafaced/ui`

Every static asset served from `/coins/` (`packages/ui/assets/coins/`) is listed in `src/components/coins/manifest.json` with its source path and licence. No unlicensed repository (`nvstly/icons`, `davidepalazzo/ticker-logos`) is vendored, no third-party CDN is hot-linked at runtime, and zero `<text>` monogram SVGs are permitted.

| Source                                                                        | Licence            | Count | Used for                                                                     |
| ----------------------------------------------------------------------------- | ------------------ | ----: | ---------------------------------------------------------------------------- |
| [0xa3k5/web3icons](https://github.com/0xa3k5/web3icons)                       | MIT                |   138 | Crypto marks, network marks and Coinbase                                     |
| [trustwallet/assets](https://github.com/trustwallet/assets)                   | MIT                |    56 | Crypto marks, looked up by contract address (converted to 96×96 WebP)        |
| [simple-icons/simple-icons](https://github.com/simple-icons/simple-icons)     | CC0-1.0            |    29 | Company marks, set on a disc                                                 |
| [gilbarbara/logos](https://github.com/gilbarbara/logos)                       | CC0-1.0            |    14 | Company marks, set on a disc                                                 |
| [lobehub/lobe-icons](https://github.com/lobehub/lobe-icons)                   | MIT                |     7 | Company marks, set on a disc                                                 |
| [pheralb/svgl](https://github.com/pheralb/svgl)                               | MIT                |     1 | Mercado Libre                                                                |
| [spothq/cryptocurrency-icons](https://github.com/spothq/cryptocurrency-icons) | CC0-1.0            |    10 | Additional crypto SVGs                                                       |
| [HatScripts/circle-flags](https://github.com/HatScripts/circle-flags)         | MIT                |     1 | A currency flag                                                              |
| INTAFACED original                                                            | INTAFACED-original |    11 | The `IFC` brand mark and plain emblems for metals, energy, an index and PURR |

These licences cover the drawing of a mark. The names and logos stay trademarks of their owners, and the app shows each one only beside the market it names. `Broadcom` and `MiniMax` come from other libraries because Simple Icons lists them under the companies' own terms. Amazon has no logo here: Simple Icons withdrew it for want of permission.

A file must belong to the project the venue lists, not only share its ticker: check the project's name and contract address in the source. A market without a licensed logo shows the lettered disc (`data-fallback="lettered"`); `venue-markets.json` lists which.
