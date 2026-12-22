import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@intafaced/ui/lit';

export function WhyKey({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger className="ac-why" aria-label={label} openOnHover delay={250}>
        <Info size={12} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="ac-why-note">
        {children}
      </PopoverContent>
    </Popover>
  );
}
