# Access for the lit look

WCAG 2.2 AA at the worst pixel. Owner: the access lane. Rules come from `@intafaced/ui/a11y/a11y.css` (after `lit.css`), scoped to `data-look="lit"`, logical properties only.

- axe does not sample behind blur: the look gate hides the text, screenshots the backdrop and calls `worstPixelContrast`. Money figures sit on solid or 80%+ tinted panels.
- Safari never reports Reduce Transparency, so `data-surfaces="solid"` has an in-app switch; nobody can turn it off against their own system setting.
- Fixed bars carry `data-obscures="top"` or `"bottom"` (SC 2.4.11). RTL: `data-ltr` for addresses, hashes, IBANs and figures; `data-dir-auto`; `data-flip-rtl`. 3D objects are `aria-hidden` with text in `data-sr-only`.
