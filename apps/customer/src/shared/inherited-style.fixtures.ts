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
