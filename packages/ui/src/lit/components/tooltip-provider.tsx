import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';

const TOOLTIP_OPEN_DELAY_MS = 500;
const TOOLTIP_CLOSE_DELAY_MS = 200;

export function TooltipProvider({
  delay = TOOLTIP_OPEN_DELAY_MS,
  closeDelay = TOOLTIP_CLOSE_DELAY_MS,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} {...props} />;
}
