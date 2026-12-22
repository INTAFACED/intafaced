# The desktop app: its colours and sizes

GENERATED from [desktop.ts](desktop.ts) by `pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts`. Change the values there; a test fails when this page and the code differ.

Draws with the app's parts: the `--app-*` names, over the `--lit-*` roles. Never `--ds-*`. Its own copy of every part's styles is in [src/app/desktop](../../app/desktop): a change there moves no other product.

## Colours

| Colour    | Used as                                                                             |
| --------- | ----------------------------------------------------------------------------------- |
| `#0d1016` | `page` `page-2` `on-market` `solid-wall`                                            |
| `#f1f5fb` | `text-1` `secondary-fg` `accent-pair` `object-fg` `refusal-fg`                      |
| `#a9b4c5` | `text-2` `legal-border` `status-unknown`                                            |
| `#929fb4` | `text-3` `text-disabled`                                                            |
| `#222730` | `line` `solid-rim` `solid-rim-dim`                                                  |
| `#364152` | `line-strong` `glass-rim` `glass-rim-dim` `refusal-border`                          |
| `#1b1f28` | `grid-line`                                                                         |
| `#afceff` | `accent-fill` `accent-fill-2` `primary-bg` `accent` `accent-text` `object-spark-bg` |
| `#0b1523` | `on-accent` `primary-fg` `object-spark-fg`                                          |
| `#6be6c0` | `up` `up-text` `status-done`                                                        |
| `#ff8f92` | `down` `down-text` `error-text` `status-failed`                                     |
| `#10141c` | `solid-bg` `header-tint` `refusal-bg`                                               |
| `#1a212c` | `solid-bg-raised` `secondary-bg` `control-bg` `accent-deep` `legal-bg`              |
| `#0a0d12` | `solid-bg-sunken`                                                                   |
| `#12233a` | `top-glow`                                                                          |
| `#8fb8ff` | `focus`                                                                             |
| `#f1c67a` | `warn-text` `link-4` `test-tag-fg` `status-pending` `status-stale`                  |
| `#6a97f0` | `link-1`                                                                            |
| `#b2a1ee` | `link-2`                                                                            |
| `#63dbb8` | `link-3`                                                                            |
| `#ffffff` | `accent-hot` `legal-fg`                                                             |
| `#ffa726` | `study-1`                                                                           |
| `#ec407a` | `study-2`                                                                           |
| `#27c6da` | `study-3`                                                                           |

Inside the product's own frame these change:

| Colour | Used as |
| ------ | ------- |

## Text

| Role      | Size    | Line    | Weight |
| --------- | ------- | ------- | ------ |
| `hero`    | 34px    | 40px    | 560    |
| `figure`  | 25px    | 30px    | 550    |
| `title`   | 20px    | 26px    | 560    |
| `heading` | 14px    | 20px    | 560    |
| `body`    | 13px    | 18px    | 440    |
| `label`   | 12px    | 16px    | 450    |
| `micro`   | 11px    | 15px    | 450    |
| `pane`    | 20px    | 26px    | 560    |
| `caption` | 11px    | 14px    | 560    |
| `readout` | 12px    | 18px    | 440    |
| `notice`  | 13px    | 18px    | 440    |
| `menu`    | 13px    | 18px    | 440    |
| `quote`   | 1rem    | 1.25rem | 570    |
| `total`   | 1.25rem | 1.5rem  | 530    |

## Sizes, corners and motion

The roles: `cents-size` 1em · `cents-shift` 0 · `radius-panel` 0px · `radius-tile` 6px · `radius-key` 6px · `radius-control` 6px · `radius-mark` 0.125rem · `radius-chip` 4px · `t-quick` 120ms · `t-base` 160ms · `t-slow` 600ms · `gap-section` 12px · `gap-item` 8px · `pad-panel` 14px · `row-h` 34px · `table-head-h` 28px · `control-h` 32px · `legal-band-min-h` 44px · `topbar-h` 52px · `dock-h` 4.8125rem

Its own (`--app-*`): `portfolio-history` 280px · `portfolio-top` 52px · `portfolio-row` 24px · `portfolio-tabs` 43px · `portfolio-caption` 13px · `portfolio-value` 32px · `hit` 44px · `focus-gap` 2px · `r-action` 6px · `widget-limit` 42dvh · `canvas-width` 100% · `balance-size` 34px · `balance-track` -0.045em · `press-scale` 1 · `glow-reach` 0px · `t-hero` 34px · `lh-hero` 40px · `w-hero` 560 · `t-title` 20px · `lh-title` 26px · `w-title` 560 · `t-head` 14px · `lh-head` 20px · `lh-read` 22px · `w-head` 560 · `t-body` 13px · `lh-body` 18px · `w-body` 530 · `t-label` 12px · `lh-label` 16px · `w-label` 450 · `t-entry` 34px · `lh-entry` 40px · `w-figure` 440 · `w-strong` 560 · `track-hero` -0.045em · `sp-1` 4px · `sp-2` 8px · `sp-3` 12px · `sp-4` 16px · `sp-5` 24px · `sp-6` 32px · `sp-7` 48px · `margin-phone` 16px · `gap-panel` 0px · `content-max` 100% · `article-max` 760px · `row-1` 34px · `row-2` 44px · `row-card` 48px · `row-receipt` 30px · `row-head` 42px · `key-h` 32px · `chip-h` 24px · `field-h` 34px · `icon-key` 28px · `action-disc` 32px · `avatar` 28px · `topbar-phone` 56px · `topbar-laptop` 52px · `testbar-h` 0px · `tabbar-h` 64px · `tabbar-inset` 12px · `sheet-w` 440px · `sheet-w-wide` 820px · `sheet-tallest` 960px · `r-panel` 0px · `r-sheet` 10px · `r-tile` 6px · `r-bento` 0px · `r-chip` 4px · `r-field` 6px · `r-round` 999px · `r-card` 10px · `hairline` 1px · `dot-step` 18px · `studio-art` 128px · `studio-art-l` 0px · `bento-min` 64px · `m-quick` 120ms · `m-tab` 150ms · `m-swap` 160ms · `m-sheet` 160ms · `m-flash` 600ms · `press` 1 · `press-row` 1 · `nudge` 1px · `ic` 18px · `ic-s` 15px · `mark` 22px · `mark-l` 32px · `mark-s` 20px · `avatar-l` 44px · `dot` 6px · `dot-news` 7px · `bar-thin` 4px · `bar-split` 6px · `tag-h` 18px · `upt-h` 20px · `code-h` 204px · `ident-disc` 32px · `contents-row` 30px · `act-h` 34px · `chart-h` 136px · `chart-h-l` 236px · `chart-gutter` 72px · `bars-h` 28px · `bars-h-l` 72px · `metal-h` 196px · `metal-h-l` 168px · `done-mark` 36px · `caret-h` 30px · `seg-h` 26px · `palette-w` 560px · `palette-row` 44px · `brand-h` 28px · `r-mark` 2px · `r-bar` 1px · `screen` 100vh · `sheet-gap` 96px · `m-live` 2000ms · `m-caret` 1100ms · `m-track` 2400ms · `ring-dot` 10px · `code-box` 42px · `done-check` 28px · `switch-w` 32px · `switch-h` 18px · `switch-knob` 14px · `tick` 16px · `ic-xs` 14px · `step-mark` 18px · `disc` 28px · `skel-bar` 12px · `skel-bar-2` 10px · `field-tall` 60px · `field-area` 96px · `daylabel-h` 28px · `held-bar` 3px · `coin-trade` 28px · `qr` 112px · `qr-l` 128px · `pnlchart-h` 136px · `pnlchart-h-l` 236px · `metal-h-wallet` 168px · `m-held` 1000ms · `dot-unread` 8px · `chart-h-home` 236px · `price-col` 80px · `m-stagger` 150ms · `cmd-h` 475px · `cmd-menu-h` 320px · `cmd-menu-rows` 216px · `cmd-menu-rest` 104px · `cmd-r-window` 26px · `cmd-head-h` 64px · `cmd-w-search` 450 · `cmd-ic-search` 18px · `cmd-facts-h` 60px · `cmd-w-fact` 550 · `cmd-lh-fact` 19px · `cmd-lh-note` 14px · `cmd-sp-13` 13px · `cmd-sp-30` 30px · `cmd-ic` 17px · `cmd-t-row` 14px · `cmd-lh-row` 18px · `cmd-w-row` 510 · `cmd-t-note` 12.5px · `cmd-t-say` 15px · `cmd-lh-say` 22px · `cmd-w-say` 550 · `cmd-choice-h` 62px · `cmd-w-choice` 520 · `cmd-cap-h` 19px · `cmd-r-cap` 5px · `cmd-sp-bleed` 38px · `cmd-sp-18` 18px · `cmd-t-figure` 16px · `cmd-field-h` 42px · `cmd-sp-10` 10px · `cmd-t-search` 18px · `cmd-r-row` 10px · `cmd-group-h` 28px · `cmd-r-tab` 7px · `cmd-row-h` 38px · `cmd-sp-row` 5px · `cmd-market-h` 88px · `cmd-sp-14` 14px · `cmd-t-more` 11px · `cmd-spark-h` 58px · `cmd-sp-foot` 6px · `cmd-foot-h` 46px · `cmd-key-h` 36px · `cmd-sp-menu` 42px · `cmd-r-menu` 16px · `cmd-sp-menu-bleed` 20px · `cmd-sp-hair` 2px · `cmd-r-line` 9px · `cmd-menu-line-h` 36px · `cmd-sp-in` 6px · `cmd-chip-h` 24px · `cmd-t-small` 12px · `cmd-card-h` 126px · `cmd-card-w` 204px · `cmd-axis-w` 58px · `cmd-axis-h` 20px · `cmd-form-label` 202px · `cmd-form-w` 378px

151 more values (mixes, shadows, gradients, faces and curves) are in the code only.
