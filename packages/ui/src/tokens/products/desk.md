# The desk: its colours and sizes

GENERATED from [desk.ts](desk.ts) by `pnpm --filter @intafaced/ui exec tsx src/tokens/generate.ts`. Change the values there; a test fails when this page and the code differ.

Draws with the `--lit-*` roles and its own `--ds-*` names. The app's `--app-*` reach only the sheets it still borrows from the app.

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

| Colour    | Used as       |
| --------- | ------------- |
| `#0f2a1f` | `top-glow`    |
| `#0a1612` | `header-tint` |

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
| `quote`   | 1rem       | 1.25rem   | 570    |
| `total`   | 1.25rem    | 1.5rem    | 530    |

## Sizes, corners and motion

The roles: `cents-size` 0.6em · `cents-shift` 0 · `radius-panel` 12px · `radius-tile` 8px · `radius-key` 999px · `radius-control` 6px · `radius-mark` 0.125rem · `radius-chip` 4px · `t-quick` 120ms · `t-base` 160ms · `t-slow` 600ms · `gap-section` 16px · `gap-item` 10px · `pad-panel` 14px · `row-h` 41px · `table-head-h` 30px · `control-h` 32px · `legal-band-min-h` 44px · `topbar-h` 56px · `dock-h` 4.8125rem

32 more values (mixes, shadows, gradients, faces and curves) are in the code only.
