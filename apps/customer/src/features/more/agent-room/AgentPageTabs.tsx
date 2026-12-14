import { ChipGroup } from '@intafaced/ui/app';

export function AgentPageTabs<Page extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: readonly { value: Page; label: string }[];
  value: Page;
  onChange: (next: Page) => void;
  label: string;
}) {
  return (
    <div data-testid="agent-page-tabs" style={{ maxInlineSize: '100%' }}>
      <ChipGroup<Page>
        options={items.map((item) => ({ id: item.value, label: item.label }))}
        chosen={value}
        onChoose={onChange}
        label={label}
        scroll
      />
    </div>
  );
}
