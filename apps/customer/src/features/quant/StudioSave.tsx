import { quantStrategyHeadSchema, type QuantStrategyHead } from '@intafaced/contracts/quant-algo';
import { useState } from 'react';
import { z } from 'zod';
import { QUANT_STUDIO_SAVE, QUANT_STUDIO_UPDATE } from '@intafaced/contracts/quant-studio-procedures';
import { parsesAs, type ApiResult } from '../../shared/api';
import { signedDecimalSchema } from '../../shared/money';
import { Button, Field, Loading } from '../../shared/ui';
import { QuotaAwareFailure } from './quota-refusal';
import { useApi } from '../session';
import { studioCopy } from './studio-copy';
import { useRuleWords } from './SignalBuilder';
import { ruleRefusal, signalRulesFilled, trimSignalRules } from './signal-rules';
import { fingerprint, saveKey, type StudioLink, type StudioRules } from './studio-save';

function savable(rules: StudioRules): boolean {
  return Boolean(
    rules.name.trim() &&
    signedDecimalSchema.safeParse(rules.cash.trim()).success &&
    (rules.modules
      ? signalRulesFilled(rules.modules)
      : rules.blocks.length > 0 && rules.blocks.every((b) => b.symbol.trim() && signedDecimalSchema.safeParse(b.qty.trim()).success)) &&
    rules.risk.maxDrawdown.trim() &&
    rules.risk.maxNotional.trim() &&
    rules.risk.kill.trim(),
  );
}

function missingRuleInputs(rules: StudioRules): ('symbol' | 'signal.fast' | 'signal.slow' | 'sizing.value')[] {
  if (!rules.modules) return [];
  const m = rules.modules;
  return (
    [
      ['symbol', m.symbol],
      ['signal.fast', m.signal.fast],
      ['signal.slow', m.signal.slow],
      ['sizing.value', m.sizing.value],
    ] as const
  )
    .filter(([, value]) => !value.trim())
    .map(([name]) => name);
}

const savedHead = quantStrategyHeadSchema.extend({ releaseNote: z.string().default('') });

export function StudioSave({
  rules,
  link,
  onSaved,
}: {
  rules: StudioRules;
  link: StudioLink;
  onSaved: (head: QuantStrategyHead, saved: string) => void;
}) {
  const api = useApi();
  const { t } = studioCopy.useCopy();
  const [busy, setBusy] = useState(false);
  const [releaseNote, setReleaseNote] = useState('');
  const [keptNote, setKeptNote] = useState<string | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const current = fingerprint(rules);
  const unchanged = link.saved === current;
  const ready = savable(rules);
  const { label, refusalText } = useRuleWords();
  const missing = missingRuleInputs(rules).map((name) => label[name]);
  const [tried, setTried] = useState(false);
  const refusal = failure ? ruleRefusal(failure.message) : null;

  async function save() {
    if (busy || unchanged) return;
    if (!ready) {
      setTried(true);
      return;
    }
    setTried(false);
    setBusy(true);
    setFailure(null);
    setKeptNote(null);
    const note = releaseNote.trim();
    const body = {
      name: rules.name.trim(),
      cash: rules.cash.trim(),
      blocks: rules.modules ? [] : rules.blocks.map((b) => ({ side: b.side, symbol: b.symbol.trim(), qty: b.qty.trim() })),
      modules: rules.modules ? trimSignalRules(rules.modules) : null,
      risk: { maxDrawdown: rules.risk.maxDrawdown.trim(), maxNotional: rules.risk.maxNotional.trim(), kill: rules.risk.kill.trim() },
      environment: 'paper',
      presentedAs: 'paper',
      idempotencyKey: saveKey(link),
      ...(note ? { releaseNote: note } : {}),
    };
    const res =
      link.strategyId && link.version
        ? await api.call(QUANT_STUDIO_UPDATE, { ...body, id: link.strategyId }, { accept: parsesAs(savedHead) })
        : await api.call(QUANT_STUDIO_SAVE, { ...body, clientStrategyId: link.clientStrategyId }, { accept: parsesAs(savedHead) });
    setBusy(false);
    if (res.ok) {
      if (res.data.releaseNote === note) setReleaseNote('');
      else setKeptNote(res.data.releaseNote);
      onSaved(res.data, fingerprint(res.data));
    } else setFailure(res);
  }

  return (
    <div className="quant-save" data-testid="quant-save">
      <Field
        label={t('releaseNote')}
        hint={t('releaseNoteHint')}
        value={releaseNote}
        onChange={(event) => setReleaseNote(event.currentTarget.value)}
        disabled={busy}
      />
      <Button type="button" onClick={() => void save()} disabled={busy || unchanged} data-testid="quant-save-library">
        {t('save')}
      </Button>
      <p className="lt-muted" role="status" data-testid="quant-save-state">
        {unchanged && link.version
          ? t('savedAs', { version: link.version })
          : !ready
            ? missing.length > 0
              ? t(tried ? 'refusedMissing' : 'incompleteNamed', { inputs: missing.join(', ') })
              : t('incomplete')
            : link.version
              ? t('changedSince', { version: link.version })
              : t('notSaved')}
      </p>
      {keptNote !== null && (
        <p role="status" data-testid="quant-save-note-kept">
          {keptNote ? t('noteReplayed', { note: keptNote }) : t('noteReplayedBlank')}
        </p>
      )}
      {busy && <Loading label={t('saving')} />}
      {failure && refusal ? (
        <p role="alert" className="error-text" data-testid="quant-save-refusal">
          {refusalText(refusal)}
        </p>
      ) : (
        failure && <QuotaAwareFailure result={failure} retry={() => void save()} />
      )}
    </div>
  );
}
