/**
 * A chip group: ranges, filters and sorts. The chosen chip is the one lit; each chip is
 * drawn 28 high inside a 44 hit band.
 */
export function ChipGroup<Id extends string>({
  options,
  chosen,
  onChoose,
  label,
  spread = false,
  quick = false,
}: {
  options: readonly { id: Id; label: string }[];
  chosen: Id | null;
  onChoose: (id: Id) => void;
  label: string;
  spread?: boolean;
  quick?: boolean;
}) {
  const cls = `app-chips${spread ? ' app-chips--spread' : ''}${quick ? ' app-chips--quick' : ''}`;
  return (
    <div className={cls} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className="app-chip" aria-pressed={!quick && o.id === chosen} onClick={() => onChoose(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
