import { shortReference } from './reference';

export function ShortReference({ id, className }: { id: string | null | undefined; className?: string }) {
  if (!id) return null;
  return (
    <span lang="zxx" className={className} title={id} data-reference={id}>
      {shortReference(id)}
    </span>
  );
}
