export function PersonMark({ name }: { name: string }) {
  return (
    <span className="app-msg__av" aria-hidden="true">
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
