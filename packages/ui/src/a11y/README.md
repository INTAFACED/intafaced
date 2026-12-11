# Access for the lit look

WCAG 2.2 AA at the worst pixel, for every screen on the look. Owner: the access lane. Import logic from `@intafaced/ui/a11y` and rules from `@intafaced/ui/a11y/a11y.css` (after `lit.css`). Every CSS rule is scoped to `data-look="lit"` and uses logical properties only.

- Contrast: 4.5:1 text, 3:1 large text and controls, no rounding. axe does not sample behind blur, so the look gate hides the text, screenshots the backdrop and calls `worstPixelContrast`. Money figures sit on solid or 80%+ tinted panels.
- Solid surfaces: `data-surfaces="solid"` when the person turns it on or the system asks for more contrast, forced colours or less transparency. Safari never reports Reduce Transparency, so the switch is in the app. Nobody can turn it off against their own system setting.
- Fixed bars carry `data-obscures="top"` or `"bottom"` so a focused control scrolls clear (SC 2.4.11).
- Controls are at least 24 by 24 px (SC 2.5.8); the focus ring never draws less than `--lit-focus` with a page-coloured halo.
- Right to left: `data-ltr` keeps addresses, hashes, IBANs and figures left-to-right; `data-dir-auto` isolates user text; `data-flip-rtl` mirrors directional icons.
- 3D objects are `aria-hidden`; what they show is said in text with `data-sr-only`.
