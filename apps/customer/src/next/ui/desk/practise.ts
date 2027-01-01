import { Command } from '../../base/command/command.ts';
import { rehearse } from '../../base/command/rehearse.ts';
import type { Plug } from '../../plug.ts';

/** What the first opening of the desk's Search and its first letter read, read before that for nobody. A Search of its own, so that the person's stays as it is. */
export function practise(reader: Plug): () => void {
  let own: Command | null = null;
  const c = (): Command => (own ??= new Command(reader, { here: () => null, open: () => undefined }));
  return rehearse([() => c().rehearse(''), () => c().rehearse('b')]);
}
