# The desk: its colours and sizes

GENERATED from [desk-values.ts](desk-values.ts) and [desk.ts](desk.ts) by `pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts`. Change the values there; a test fails when this page and the code differ.

Draws with the `--lit-*` roles and its own `--ds-*` names. The app's `--app-*` reach only the sheets it still borrows from the app.

## Colours

| Colour    | Used as                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `#08090c` | `page` `page-2`                                                                                               |
| `#d6d8df` | `text-1` `secondary-fg` `refusal-fg`                                                                          |
| `#adafb8` | `text-2` `legal-border` `test-tag-fg` `status-unknown`                                                        |
| `#858791` | `text-3` `text-disabled`                                                                                      |
| `#f2f2f4` | `accent` `accent-pair` `accent-text` `accent-fill` `accent-fill-2` `primary-bg` `object-fg` `object-spark-bg` |
| `#ffffff` | `accent-hot` `focus` `legal-fg`                                                                               |
| `#222328` | `accent-deep` `secondary-bg` `control-bg` `legal-bg`                                                          |
| `#0b0c0e` | `on-accent` `primary-fg` `object-spark-fg`                                                                    |
| `#59d499` | `up` `up-text` `status-done` `link-1`                                                                         |
| `#ff6363` | `down` `down-text` `error-text` `status-failed`                                                               |
| `#04140c` | `on-market`                                                                                                   |
| `#15161b` | `solid-bg`                                                                                                    |
| `#1d1e23` | `solid-bg-raised` `object-bg` `refusal-bg`                                                                    |
| `#0d0e13` | `solid-bg-sunken`                                                                                             |
| `#090a0d` | `solid-wall`                                                                                                  |
| `#e3b55f` | `warn-text` `status-pending` `status-stale`                                                                   |
| `#ff9217` | `study-1`                                                                                                     |
| `#e282c1` | `study-2`                                                                                                     |
| `#56c2ff` | `study-3`                                                                                                     |
| `#a485ff` | `link-2`                                                                                                      |
| `#ffc531` | `link-3`                                                                                                      |
| `#ecacd6` | `link-4`                                                                                                      |

## Text

| Role      | Size | Line | Weight |
| --------- | ---- | ---- | ------ |
| `hero`    | 16px | 20px | 500    |
| `figure`  | 16px | 20px | 500    |
| `title`   | 15px | 19px | 600    |
| `heading` | 12px | 15px | 600    |
| `body`    | 12px | 15px | 400    |
| `label`   | 12px | 15px | 500    |
| `micro`   | 11px | 14px | 400    |
| `pane`    | 12px | 15px | 500    |
| `caption` | 11px | 14px | 400    |
| `readout` | 11px | 14px | 400    |
| `notice`  | 12px | 15px | 400    |
| `menu`    | 12px | 15px | 400    |

## Sizes, corners and motion

The roles: `cents-size` 1em · `cents-shift` 0 · `radius-panel` 2px · `radius-tile` 4px · `radius-key` 4px · `radius-control` 4px · `radius-mark` 2px · `radius-chip` 4px · `t-quick` 120ms · `t-base` 160ms · `t-slow` 600ms · `gap-section` 12px · `gap-item` 8px · `pad-panel` 10px · `row-h` 22px · `table-head-h` 20px · `control-h` 24px · `legal-band-min-h` 44px · `topbar-h` 32px · `dock-h` 4.8125rem

33 more values (mixes, shadows, gradients, faces and curves) are in the code only.

## Contrast

Measured. Text needs 4.5 or more, so `text-3` never sits on a control.

| Text         | canvas | panel | well | row under the pointer | control |
| ------------ | ------ | ----- | ---- | --------------------- | ------- |
| `text-1`     | 13.9   | 12.6  | 13.5 | 11.6                  | 11      |
| `text-2`     | 9.1    | 8.2   | 8.8  | 7.6                   | 7.1     |
| `text-3`     | 5.5    | 5     | 5.3  | 4.6                   | 4.3     |
| `up-text`    | 10.7   | 9.7   | 10.3 | 8.9                   | 8.4     |
| `down-text`  | 6.8    | 6.2   | 6.6  | 5.7                   | 5.3     |
| `warn-text`  | 10.4   | 9.4   | 10.1 | 8.7                   | 8.2     |
| `error-text` | 6.8    | 6.2   | 6.6  | 5.7                   | 5.3     |

## Its own names

`up` and `down` are what everyone starts with (`market-colours.ts`); each person can change their own, and danger stays red.

| Name                   | Value                                                                                                                                                     | For                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `--ds-seam`            | `#090a0d`                                                                                                                                                 | the dark cut between two panels                                           |
| `--ds-edge`            | `inset 0 1px 0 rgba(255, 255, 255, 0.028)`                                                                                                                | a panel's faint light top edge                                            |
| `--ds-well-edge`       | `inset 0 1px 0 rgba(0, 0, 0, 0.35)`                                                                                                                       | a well's dark top edge                                                    |
| `--ds-lift-hover`      | `rgba(255, 255, 255, 0.035)`                                                                                                                              | a row under the pointer, a quiet chip                                     |
| `--ds-lift-control`    | `rgba(255, 255, 255, 0.055)`                                                                                                                              | a field, a key, a chosen tab                                              |
| `--ds-lift-chosen`     | `rgba(255, 255, 255, 0.09)`                                                                                                                               | the chosen one of several                                                 |
| `--ds-lift-thumb`      | `rgba(255, 255, 255, 0.1)`                                                                                                                                | a segmented control's chosen half                                         |
| `--ds-lift-key`        | `rgba(255, 255, 255, 0.08)`                                                                                                                               | a keyboard key                                                            |
| `--ds-lift-search`     | `rgba(255, 255, 255, 0.06)`                                                                                                                               | the search box in the top bar                                             |
| `--ds-strong`          | `#f2f2f4`                                                                                                                                                 | the few words that lead a panel                                           |
| `--ds-notice-bg`       | `#2a2416`                                                                                                                                                 | the disconnected notice                                                   |
| `--ds-notice-fg`       | `#f0d6a4`                                                                                                                                                 | its words                                                                 |
| `--ds-bar-level`       | `11%`                                                                                                                                                     | a book level's bar: this much of the up or down colour                    |
| `--ds-bar-balance`     | `70%`                                                                                                                                                     | a long and short balance bar                                              |
| `--ds-bar-exposure`    | `65%`                                                                                                                                                     | an exposure bar                                                           |
| `--ds-bar-volume`      | `13%`                                                                                                                                                     | the chart's volume bars: this much of the up or down colour               |
| `--ds-glow-h`          | `320px`                                                                                                                                                   | how far down the glow falls                                               |
| `--ds-glow-win`        | `radial-gradient(42% 100% at 50% 0%, rgba(64, 150, 128, 0.38) 0%, rgba(64, 150, 128, 0.11) 45%, transparent 100%)`                                        | behind the panels: a winning day                                          |
| `--ds-glow-win-over`   | `radial-gradient(50% 300px at 50% 0%, rgba(64, 150, 128, 0.16) 0%, rgba(64, 150, 128, 0.1) 35%, rgba(64, 150, 128, 0.04) 72%, transparent 100%)`          | the same light, screened over them                                        |
| `--ds-glow-loss`       | `radial-gradient(42% 100% at 50% 0%, rgba(112, 120, 136, 0.38) 0%, rgba(112, 120, 136, 0.11) 45%, transparent 100%)`                                      | behind the panels: a losing day, never red                                |
| `--ds-glow-loss-over`  | `radial-gradient(50% 300px at 50% 0%, rgba(112, 120, 136, 0.16) 0%, rgba(112, 120, 136, 0.1) 35%, rgba(112, 120, 136, 0.04) 72%, transparent 100%)`       | the same light, screened over them                                        |
| `--ds-glow-stale`      | `radial-gradient(42% 100% at 50% 0%, rgba(190, 140, 60, 0.38) 0%, rgba(190, 140, 60, 0.11) 45%, transparent 100%)`                                        | behind the panels: prices are old, whatever the day                       |
| `--ds-glow-stale-over` | `radial-gradient(50% 300px at 50% 0%, rgba(190, 140, 60, 0.16) 0%, rgba(190, 140, 60, 0.1) 35%, rgba(190, 140, 60, 0.04) 72%, transparent 100%)`          | the same light, screened over them                                        |
| `--ds-drawer-bg`       | `rgba(22, 23, 28, 0.84)`                                                                                                                                  | a wing opened as a drawer                                                 |
| `--ds-drawer-blur`     | `blur(34px) saturate(150%)`                                                                                                                               | what the drawer does to the desk behind it                                |
| `--ds-drawer-shadow`   | `inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px rgba(255, 255, 255, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.55), 0 30px 90px -10px rgba(0, 0, 0, 0.7)` | its light edge, rim and shadow                                            |
| `--ds-drawer-panel`    | `rgba(255, 255, 255, 0.028)`                                                                                                                              | a panel on the drawer                                                     |
| `--ds-drawer-head`     | `rgba(28, 29, 35, 0.96)`                                                                                                                                  | a table's fixed header on the drawer                                      |
| `--ds-w-figure`        | `450`                                                                                                                                                     | figures                                                                   |
| `--ds-w-label`         | `500`                                                                                                                                                     | tabs, names, keys                                                         |
| `--ds-w-strong`        | `600`                                                                                                                                                     | the review key, a panel total                                             |
| `--ds-t-badge`         | `10px`                                                                                                                                                    | the letter on a coin's badge, and nothing else                            |
| `--ds-t-sheet`         | `13px`                                                                                                                                                    | the review before money moves                                             |
| `--ds-features`        | `"tnum" 1, "ss03" 1, "calt" 1, "kern" 1, "liga" 1`                                                                                                        | Inter's figures and shapes, for font-feature-settings                     |
| `--ds-font-chart`      | `'Inter Desk Chart', 'Inter Desk', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`                                                       | a canvas cannot switch features on, so it draws with a copy that has them |
| `--ds-h-foot`          | `22px`                                                                                                                                                    | the status line                                                           |
| `--ds-h-head`          | `28px`                                                                                                                                                    | a panel's head                                                            |
| `--ds-h-columns`       | `20px`                                                                                                                                                    | a list's column names                                                     |
| `--ds-h-book`          | `16px`                                                                                                                                                    | a book level                                                              |
| `--ds-h-tape`          | `14px`                                                                                                                                                    | a trade                                                                   |
| `--ds-h-mid`           | `26px`                                                                                                                                                    | the book's middle price                                                   |
| `--ds-h-review`        | `32px`                                                                                                                                                    | the Review key                                                            |
| `--ds-h-row-key`       | `18px`                                                                                                                                                    | a key inside a row                                                        |
| `--ds-h-check`         | `17px`                                                                                                                                                    | a line of the checks before sending                                       |
| `--ds-h-chart`         | `120px`                                                                                                                                                   | a small chart, at most                                                    |
| `--ds-h-chart-head`    | `26px`                                                                                                                                                    | its head                                                                  |
| `--ds-h-chart-days`    | `120px`, under 2200px wide `60px`                                                                                                                         | the result of each day                                                    |
| `--ds-h-chart-funding` | `88px`                                                                                                                                                    | the funding paid each day                                                 |
| `--ds-h-chart-hours`   | `56px`                                                                                                                                                    | the funding rate hour by hour                                             |
| `--ds-dot`             | `6px`                                                                                                                                                     | the mark beside the connection                                            |
| `--ds-bar`             | `5px`                                                                                                                                                     | a balance or exposure bar                                                 |
| `--ds-runway`          | `48px`                                                                                                                                                    | how long the bar to liquidation is                                        |
| `--ds-runway-bar`      | `3px`                                                                                                                                                     | and how thick                                                             |
| `--ds-switch`          | `20px`                                                                                                                                                    | a switch's track                                                          |
| `--ds-switch-track`    | `12px`                                                                                                                                                    | and its height                                                            |
| `--ds-coin`            | `14px`                                                                                                                                                    | a coin's badge                                                            |
| `--ds-key`             | `16px`                                                                                                                                                    | a keyboard key                                                            |
| `--ds-avatar`          | `22px`                                                                                                                                                    | the person's badge                                                        |
| `--ds-search`          | `420px`, under 2200px wide `200px`                                                                                                                        | the search box in the top bar                                             |
| `--ds-sheet-w`         | `440px`                                                                                                                                                   | the review                                                                |
| `--ds-sheet-key`       | `34px`                                                                                                                                                    | its two keys                                                              |
| `--ds-r-key`           | `3px`                                                                                                                                                     | a tag, a chosen half                                                      |
| `--ds-r-review`        | `5px`                                                                                                                                                     | the Review key                                                            |
| `--ds-r-bar`           | `6px`                                                                                                                                                     | the search box and the drawer keys in the top bar                         |
| `--ds-r-drawer`        | `18px`                                                                                                                                                    | a drawer                                                                  |
| `--ds-r-sheet`         | `18px`                                                                                                                                                    | the review                                                                |
| `--ds-r-sheet-key`     | `9px`                                                                                                                                                     | its keys                                                                  |
| `--ds-gap-stack`       | `7px`                                                                                                                                                     | between lines of the ticket                                               |
| `--ds-gap-chips`       | `4px`                                                                                                                                                     | between chips, between a name and its figure                              |
| `--ds-gap-tabs`        | `12px`                                                                                                                                                    | between a panel's tabs                                                    |
| `--ds-gap-strip`       | `22px`                                                                                                                                                    | between the market strip's figures                                        |
| `--ds-gap-tight`       | `6px`                                                                                                                                                     | between the book's columns, at least                                      |
| `--ds-gap-hair`        | `2px`                                                                                                                                                     | between things that belong together                                       |
| `--ds-gap-bar`         | `16px`                                                                                                                                                    | between the top bar's parts                                               |
| `--ds-gap-end`         | `14px`                                                                                                                                                    | between the keys at the bar's end                                         |
| `--ds-seam-w`          | `1px`                                                                                                                                                     | how wide the cut between panels is                                        |
| `--ds-track-strip`     | `40px`, under 2200px wide `36px`                                                                                                                          | keeps this size while the chart takes the rest                            |
| `--ds-track-deck`      | `330px`, under 2200px wide `236px`                                                                                                                        | keeps this size while the chart takes the rest                            |
| `--ds-track-liquidity` | `64px`, under 2200px wide `48px`                                                                                                                          | keeps this size while the chart takes the rest                            |
| `--ds-track-book`      | `260px`, under 2200px wide `240px`                                                                                                                        | keeps this size while the chart takes the rest                            |
| `--ds-track-ticket`    | `300px`, under 2200px wide `280px`                                                                                                                        | keeps this size while the chart takes the rest                            |
| `--ds-track-tape`      | `220px`                                                                                                                                                   | keeps this size while the chart takes the rest                            |
| `--ds-track-positions` | `1400px`                                                                                                                                                  | keeps this size while the chart takes the rest                            |
| `--ds-zone-core`       | `2560px`                                                                                                                                                  | the middle zone when the wings stand beside it                            |
| `--ds-zone-scanner`    | `540px`                                                                                                                                                   | the market wing's scanner                                                 |
| `--ds-zone-drawer`     | `1268px`                                                                                                                                                  | a wing opened as a drawer                                                 |
| `--ds-zone-inset`      | `8px`                                                                                                                                                     | from the window edge to a drawer                                          |
