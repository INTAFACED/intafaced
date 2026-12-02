/**
 * For render tests of the charts (shared/box-colours.ts): happy-dom computes a custom property only on the element a
 * rule or an inline style sets it on, while in CSS every custom property inherits (CSS Custom Properties, "Defining
 * custom properties"). `inheritedStyle` adds that one rule, so a chart's box reads what its ancestors declare, as a
 * browser does; every other property is happy-dom's own. Install it with
 * `vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle)`.
 */
const ownStyle = window.getComputedStyle.bind(window);

export function inheritedStyle(element: Element, pseudo?: string | null): CSSStyleDeclaration {
  const own = ownStyle(element, pseudo);
  return new Proxy(own, {
    get(target, key) {
      if (key === 'getPropertyValue')
        return (name: string) => {
          if (!name.startsWith('--')) return target.getPropertyValue(name);
          for (let at: Element | null = element; at; at = at.parentElement) {
            const value = ownStyle(at).getPropertyValue(name);
            if (value.trim() !== '') return value;
          }
          return '';
        };
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
