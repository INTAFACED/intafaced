import { useRef, useState } from 'react';
import { Icon, PLine, Row, Skel } from '@intafaced/ui/app';
import { StateNote } from './activity-app';
import { ACTIVITY_KINDS, refusalCopy, type ActivityKind } from './deps';
import { moneyCopy } from './copy';
import { titleOf } from './activity-view';
import { groupKindsByEffect, type KnownEffect } from './tax-effects';
import { useSession } from '../../session';
import { BANK_ACTIVITY_TAX_EFFECTS } from '@intafaced/contracts/bank-activity-procedures';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const EFFECT_WORD: Record<KnownEffect, 'Tax effect income' | 'Tax effect disposal' | 'Tax effect neutral'> = {
  income: 'Tax effect income',
  disposal: 'Tax effect disposal',
  neutral: 'Tax effect neutral',
};

type State =
  | { kind: 'closed' }
  | { kind: 'loading' }
  | { kind: 'refused'; code: string }
  | { kind: 'failed' }
  | { kind: 'ready'; effects: Record<string, string>; test: boolean };

function kindWord(kind: string, copy: Copy): string {
  if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) return kind;
  const words = (['in', 'out'] as const).map((direction) =>
    titleOf({ kind: kind as ActivityKind, direction, counterparty: null } as Parameters<typeof titleOf>[0], copy.t, (key, handle) =>
      copy.t(key, { handle }),
    ),
  );
  return [...new Set(words)].join(' / ');
}

function kindList(kinds: readonly string[], copy: Copy): React.ReactNode {
  return kinds.map((kind, i) => (
    <span key={kind} data-kind={kind}>
      {i > 0 ? ', ' : ''}
      {kindWord(kind, copy)}
    </span>
  ));
}

export function TaxEffects() {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { api } = useSession();
  const [state, setState] = useState<State>({ kind: 'closed' });
  const asked = useRef(0);

  async function load() {
    const ask = ++asked.current;
    setState({ kind: 'loading' });
    const result = await api.call(BANK_ACTIVITY_TAX_EFFECTS, {});
    if (ask !== asked.current) return;
    if (result.ok) setState({ kind: 'ready', effects: result.data.effects, test: result.data.label === 'TEST' });
    else if (result.code && result.reason !== 'unreachable') setState({ kind: 'refused', code: result.code });
    else setState({ kind: 'failed' });
  }

  const open = state.kind !== 'closed';
  let body: React.ReactNode = null;
  if (state.kind === 'loading') body = <Skel rows={2} label={t('Tax effect loading')} />;
  else if (state.kind === 'failed')
    body = <StateNote kind="error" title={t('Tax effect failed')} onRetry={() => void load()} retryLabel={t('Try again')} />;
  else if (state.kind === 'refused') {
    const words = refusalCopy(state.code);
    body = (
      <StateNote
        kind="refused"
        title={words.title}
        body={state.code === 'portfolio.tax_effect_map_unset' ? t('Tax effect unset body') : words.body}
        code={words.reference}
      />
    );
  } else if (state.kind === 'ready') {
    const { groups, unset } = groupKindsByEffect(state.effects);
    body = (
      <>
        {state.test && (
          <p className="app-pline app-pline--top" data-label="tax-effects-test">
            {t('Tax effect test map')}
          </p>
        )}
        <dl className="app-lines app-acteffects" data-label="tax-effects">
          {groups.map((group) => (
            <div key={group.effect} data-slot="key-value-row" data-effect={group.effect}>
              <dt>{group.effect in EFFECT_WORD ? t(EFFECT_WORD[group.effect as KnownEffect]) : group.effect}</dt>
              <dd>{kindList(group.kinds, copy)}</dd>
            </div>
          ))}
          {unset.length > 0 && (
            <div data-slot="key-value-row" data-effect="unset">
              <dt>{t('Tax effect not set')}</dt>
              <dd>{kindList(unset, copy)}</dd>
            </div>
          )}
        </dl>
      </>
    );
  }

  return (
    <section className="app-panel" aria-label={t('Tax effect')}>
      <div className="app-acttaxkey" aria-busy={state.kind === 'loading' || undefined}>
        <Row
          size="one"
          lead={<Icon name="money" small />}
          name={open ? t('Hide tax effect groups') : t('Group by tax effect')}
          trailing={<span className="app-switch" data-on={open ? 'true' : 'false'} aria-hidden="true" />}
          onPress={() => {
            if (!open) return void load();
            asked.current += 1;
            setState({ kind: 'closed' });
          }}
        />
      </div>
      {open && <PLine top>{t('Tax effect note')}</PLine>}
      {body}
    </section>
  );
}
