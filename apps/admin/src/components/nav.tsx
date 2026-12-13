'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { MODULE_ROUTES, navNeeded, type ModuleId } from '@/lib/modules';

export function Nav({ modules }: { modules?: readonly ModuleId[] }) {
  const pathname = usePathname();
  const ROUTES = modules ? MODULE_ROUTES.filter((route) => modules.includes(route.id)) : MODULE_ROUTES;
  const links = ROUTES.map((route) => {
    const active = route.href === '/' ? pathname === '/' : pathname.startsWith(route.href);
    return (
      <Link key={route.href} href={route.href} aria-current={active ? 'page' : undefined}>
        {route.label}
      </Link>
    );
  });
  if (!navNeeded(ROUTES.length)) return null;
  const current = ROUTES.find((route) => (route.href === '/' ? pathname === '/' : pathname.startsWith(route.href)))?.label ?? 'Console';
  return (
    <>
      <nav className="adm-nav adm-nav--desktop" aria-label="Operator console">
        {links}
      </nav>
      <details className="adm-nav-mobile">
        <summary aria-label="Open operator console navigation">Menu · {current}</summary>
        <nav aria-label="Operator console">{links}</nav>
      </details>
    </>
  );
}
