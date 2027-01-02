import { useEffect } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { GetPaidPart } from '../../plug/rooms/get-paid.ts';

/** Where nobody but their own wallet sends it: what they gave back before its sale was final leaves from here as soon as it can. It draws nothing. */
export function Leaves({ sales }: { sales: Pick<GetPaidPart, 'morning' | 'follow'> }): null {
  const morning = useLive(sales.morning),
    { follow } = sales,
    codes = ('value' in morning ? morning.value.came : undefined)
      ?.filter((one) => one.ownBack && (one.waiting?.length || (one.toSend && !one.toSend.over)))
      .map((one) => one.code)
      .join(' ');
  useEffect(() => {
    if (codes) for (const code of new Set(codes.split(' '))) follow?.(code);
  }, [codes, follow]);
  return null;
}
