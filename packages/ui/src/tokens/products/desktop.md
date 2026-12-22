# The desktop app: its colours and sizes

GENERATED from [desktop.ts](desktop.ts) by `pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts`. Change the values there; a test fails when this page and the code differ.

Draws with the app's parts: the `--app-*` names, over the `--lit-*` roles. Never `--ds-*`. Its own copy of every part's styles is in [src/app/desktop](../../app/desktop): a change there moves no other product.

## Colours

| Colour    | Used as                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `#050708` | `page` `page-2` `on-market` `solid-bg-sunken` `solid-wall`                       |
| `#eff5f2` | `text-1` `accent` `accent-pair` `accent-text` `secondary-fg` `object-fg`         |
| `#a0b5ac` | `text-2` `legal-border` `test-tag-fg` `status-unknown`                           |
| `#859d93` | `text-3` `text-disabled`                                                         |
| `#16211e` | `line` `solid-rim` `solid-rim-dim`                                               |
| `#22322d` | `line-strong` `glass-rim` `glass-rim-dim` `refusal-border`                       |
| `#0e1614` | `grid-line`                                                                      |
| `#ffffff` | `accent-hot` `focus` `legal-fg`                                                  |
| `#111819` | `accent-deep` `solid-bg-raised` `secondary-bg` `control-bg` `legal-bg`           |
| `#3ce0a0` | `accent-fill` `accent-fill-2` `up` `up-text` `primary-bg` `status-done` `link-1` |
| `#04110b` | `on-accent` `primary-fg` `object-spark-fg`                                       |
| `#ff4d6a` | `down` `down-text` `error-text` `status-failed`                                  |
| `#0b0f10` | `solid-bg` `refusal-bg`                                                          |
| `#e6eeea` | `refusal-fg`                                                                     |
| `#f2c14e` | `warn-text` `status-pending` `status-stale` `link-3`                             |
| `#ffa726` | `study-1`                                                                        |
| `#ec407a` | `study-2`                                                                        |
| `#27c6da` | `study-3`                                                                        |
| `#d99bff` | `link-2`                                                                         |
| `#ff94b0` | `link-4`                                                                         |

Inside the product's own frame these change:

| Colour    | Used as           |
| --------- | ----------------- |
| `#07080a` | `page`            |
| `#0a0b0d` | `page-2`          |
| `#f6f7f8` | `text-1`          |
| `#c3c6cb` | `text-2`          |
| `#a2a7b0` | `text-3`          |
| `#898f99` | `text-disabled`   |
| `#24262a` | `line`            |
| `#383b41` | `line-strong`     |
| `#1e2024` | `grid-line`       |
| `#4bdba2` | `up`              |
| `#ff8291` | `down`            |
| `#101114` | `solid-bg`        |
| `#1c1e22` | `solid-bg-raised` |
| `#050608` | `solid-bg-sunken` |
| `#202227` | `top-glow`        |
| `#0b0c0f` | `header-tint`     |
| `#e4e7eb` | `primary-bg`      |
| `#101115` | `primary-fg`      |
| `#fafafc` | `focus`           |
| `#f4c477` | `warn-text`       |

## Text

| Role      | Size       | Line      | Weight |
| --------- | ---------- | --------- | ------ |
| `hero`    | 28px       | 34px      | 500    |
| `figure`  | 22px       | 27px      | 500    |
| `title`   | 22px       | 27px      | 500    |
| `heading` | 17px       | 22px      | 500    |
| `body`    | 13px       | 20px      | 400    |
| `label`   | 12px       | 16px      | 500    |
| `micro`   | 11px       | 15px      | 500    |
| `pane`    | 1.3125rem  | 1.6875rem | 400    |
| `caption` | 0.65625rem | 0.875rem  | 600    |
| `readout` | 0.71875rem | 1.3125rem | 400    |
| `notice`  | 0.9375rem  | 1.25rem   | 400    |
| `menu`    | 0.875rem   | 1.25rem   | 400    |

## Sizes, corners and motion

The roles: `cents-size` 0.6em · `cents-shift` 0 · `radius-panel` 12px · `radius-tile` 8px · `radius-key` 999px · `radius-control` 6px · `radius-mark` 0.125rem · `radius-chip` 4px · `t-quick` 120ms · `t-base` 160ms · `t-slow` 600ms · `gap-section` 16px · `gap-item` 10px · `pad-panel` 14px · `row-h` 41px · `table-head-h` 30px · `control-h` 32px · `legal-band-min-h` 44px · `topbar-h` 56px · `dock-h` 4.8125rem

Its own (`--app-*`): `portfolio-history` 280px · `portfolio-top` 52px · `portfolio-row` 24px · `portfolio-tabs` 43px · `portfolio-caption` 13px · `portfolio-value` 32px · `hit` 44px · `focus-gap` 2px · `r-action` 6px · `widget-limit` 42dvh · `canvas-width` 1280px · `balance-track` -0.052em · `press-scale` 0.965 · `glow-reach` 320px · `t-hero` 44px · `lh-hero` 48px · `w-hero` 400 · `t-title` 26px · `lh-title` 32px · `w-title` 400 · `t-head` 17px · `lh-head` 22px · `lh-read` 24px · `w-head` 600 · `t-body` 15px · `lh-body` 20px · `w-body` 500 · `t-label` 13px · `lh-label` 18px · `w-label` 400 · `t-entry` 56px · `lh-entry` 60px · `w-figure` 400 · `w-strong` 600 · `track-hero` -0.03em · `sp-1` 4px · `sp-2` 8px · `sp-3` 12px · `sp-4` 16px · `sp-5` 24px · `sp-6` 32px · `sp-7` 48px · `margin-phone` 16px · `margin-laptop` 32px · `gap-panel` 8px · `pad` 16px · `content-max` 1376px · `article-max` 760px · `row-1` 52px · `row-2` 60px · `row-card` 64px · `row-receipt` 40px · `row-head` 48px · `key-h` 40px · `chip-h` 28px · `field-h` 40px · `icon-key` 40px · `action-disc` 44px · `avatar` 32px · `topbar-phone` 56px · `topbar-laptop` 56px · `testbar-h` 0px · `tabbar-h` 64px · `tabbar-inset` 12px · `sheet-w` 480px · `sheet-w-wide` 820px · `sheet-tallest` 960px · `r-panel` 12px · `r-sheet` 20px · `r-tile` 8px · `r-bento` 14px · `r-chip` 6px · `r-field` 8px · `r-round` 999px · `r-card` 18px · `hairline` 1px · `dot-step` 18px · `studio-art` 128px · `studio-art-l` 156px · `bento-min` 96px · `m-quick` 120ms · `m-tab` 150ms · `m-swap` 320ms · `m-sheet` 240ms · `m-flash` 600ms · `press` 0.98 · `press-row` 0.995 · `nudge` 2px · `ic` 20px · `ic-s` 16px · `mark` 32px · `mark-l` 40px · `mark-s` 28px · `avatar-l` 64px · `dot` 6px · `dot-news` 7px · `bar-thin` 4px · `bar-split` 6px · `tag-h` 20px · `upt-h` 20px · `code-h` 204px · `ident-disc` 48px · `contents-row` 36px · `act-h` 84px · `chart-h` 136px · `chart-h-l` 262px · `chart-gutter` 72px · `bars-h` 28px · `bars-h-l` 72px · `metal-h` 196px · `metal-h-l` 212px · `done-mark` 56px · `caret-h` 44px · `seg-h` 38px · `palette-w` 560px · `palette-row` 52px · `brand-h` 40px · `r-mark` 2px · `r-bar` 1px · `screen` 100vh · `sheet-gap` 96px · `m-live` 2000ms · `m-caret` 1100ms · `m-track` 2400ms · `ring-dot` 10px · `code-box` 56px · `done-check` 28px · `switch-w` 40px · `switch-h` 24px · `switch-knob` 18px · `tick` 20px · `ic-xs` 14px · `step-mark` 24px · `disc` 44px · `skel-bar` 12px · `skel-bar-2` 10px · `field-tall` 76px · `field-area` 96px · `daylabel-h` 32px · `held-bar` 3px · `coin-trade` 36px · `qr` 112px · `qr-l` 128px · `pnlchart-h` 136px · `pnlchart-h-l` 236px · `metal-h-wallet` 232px · `m-held` 1000ms · `dot-unread` 8px · `chart-h-home` 316px · `price-col` 80px · `m-stagger` 150ms · `cmd-h` 475px · `cmd-menu-h` 320px · `cmd-r-window` 24px · `cmd-sp-bleed` 38px · `cmd-sp-18` 18px · `cmd-t-figure` 16px · `cmd-field-h` 42px · `cmd-sp-10` 10px · `cmd-t-search` 18px · `cmd-tile-h` 84px · `cmd-r-row` 10px · `cmd-group-h` 28px · `cmd-r-tab` 7px · `cmd-row-h` 38px · `cmd-sp-row` 5px · `cmd-market-h` 88px · `cmd-sp-14` 14px · `cmd-t-more` 11px · `cmd-spark-h` 58px · `cmd-sp-foot` 6px · `cmd-foot-h` 46px · `cmd-key-h` 34px · `cmd-sp-menu` 42px · `cmd-r-menu` 16px · `cmd-sp-menu-bleed` 20px · `cmd-sp-hair` 2px · `cmd-r-line` 9px · `cmd-menu-line-h` 36px · `cmd-sp-in` 6px · `cmd-chip-h` 24px · `cmd-t-small` 12px · `cmd-card-h` 126px · `cmd-card-w` 204px · `cmd-axis-w` 58px · `cmd-axis-h` 20px · `cmd-form-label` 202px · `cmd-form-w` 378px

166 more values (mixes, shadows, gradients, faces and curves) are in the code only.
