import { INCIDENT_IMPACTS, STATUS_COMPONENTS, STATUS_COMPONENT_PATTERN, type IncidentImpact } from '../notices/board.js';
import { TEMPLATE_ID_PATTERN } from '@intafaced/contracts/notify-status-page-procedures';

const TEMPLATES_MAX = 100;

export type TemplateCode =
  | 'status.template_invalid'
  | 'status.template_component_unknown'
  | 'status.template_impact_unset'
  | 'status.template_cap_reached'
  | 'status.template_not_found';

export class TemplateError extends Error {
  constructor(readonly code: TemplateCode) {
    super(code);
    this.name = 'TemplateError';
  }
}

export type IncidentTemplate = {
  readonly id: string;
  readonly name: string;
  readonly group: string | null;
  readonly title: string;
  readonly body: string;
  readonly impact: IncidentImpact | null;
  readonly components: readonly string[];
  readonly definedBy: string;
  readonly definedAt: string;
};

export type TemplateInput = {
  id: string;
  name: string;
  group?: string | null;
  title: string;
  body: string;
  impact?: string | null;
  components?: readonly string[] | null;
};

export interface TemplateStore {
  list(): Promise<readonly IncidentTemplate[]>;
  find(id: string): Promise<IncidentTemplate | null>;
  put(template: IncidentTemplate, max: number): Promise<boolean>;
  retire(id: string, by: string, at: Date): Promise<boolean>;
}

const text = (value: string | null | undefined, max: number): string | null | false => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed.length > max ? false : trimmed;
};

const sameWording = (a: IncidentTemplate, b: Omit<IncidentTemplate, 'definedBy' | 'definedAt'>) =>
  a.name === b.name &&
  a.group === b.group &&
  a.title === b.title &&
  a.body === b.body &&
  a.impact === b.impact &&
  JSON.stringify(a.components) === JSON.stringify(b.components);

export class IncidentTemplates {
  constructor(
    private readonly store: TemplateStore,
    private readonly pageComponents: () => Promise<readonly string[]>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): Promise<readonly IncidentTemplate[]> {
    return this.store.list();
  }

  async define(by: string, input: TemplateInput): Promise<IncidentTemplate> {
    const id = input.id.trim();
    const name = text(input.name, 80);
    const group = text(input.group, 80);
    const title = text(input.title, 200);
    const body = text(input.body, 8000);
    if (!TEMPLATE_ID_PATTERN.test(id) || !name || !title || !body || group === false) throw new TemplateError('status.template_invalid');
    const impact = input.impact ?? null;
    if (impact !== null && !(INCIDENT_IMPACTS as readonly string[]).includes(impact)) throw new TemplateError('status.template_invalid');
    const components = [...new Set(input.components ?? [])];
    if (components.some((c) => !STATUS_COMPONENT_PATTERN.test(c))) throw new TemplateError('status.template_component_unknown');
    if (components.some((c) => !(STATUS_COMPONENTS as readonly string[]).includes(c))) {
      const defined = new Set(await this.pageComponents());
      if (components.some((c) => !(STATUS_COMPONENTS as readonly string[]).includes(c) && !defined.has(c)))
        throw new TemplateError('status.template_component_unknown');
    }
    if (components.length > 0 && impact === null) throw new TemplateError('status.template_impact_unset');
    const wording = { id, name, group, title, body, impact: impact as IncidentImpact | null, components };
    const existing = await this.store.find(id);
    if (existing && sameWording(existing, wording)) return existing;
    const template: IncidentTemplate = { ...wording, definedBy: by, definedAt: this.now().toISOString() };
    if (!(await this.store.put(template, TEMPLATES_MAX))) throw new TemplateError('status.template_cap_reached');
    return template;
  }

  async retire(by: string, id: string): Promise<void> {
    if (!(await this.store.retire(id, by, this.now()))) throw new TemplateError('status.template_not_found');
  }
}
