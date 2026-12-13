import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { navigate } from '../../../app/location';
import { useApi } from '../../session';
import { usePreferences } from '../../../shared/preferences';
import { held, useResource, type Resource } from '../../../shared/resource';
import { useDebouncedValue } from '../../../shared/use-debounced';
import type { ApiResult } from '../../../shared/api';
import { Button, Tag } from '@intafaced/ui/lit';
import { DataTable, Loading, Panel } from '../volt/parts';
import { KNOWN_NETWORKS, networkLabel } from '../blockers';
import type { ChainRef } from '../NetworkPanels';
import { explorerCopy, type ExplorerTranslate } from './copy';
import {
  createExplorerApi,
  isNotFound,
  type ExplorerApi,
  type ExplorerBlocksPage,
  type ExplorerToken,
  type ExplorerTx,
  type ExplorerTxNetworks,
} from './explorer-api';
import { BlockerNote, NoteRow, refusalWords, short, TxTable, txStatusWords } from './pages';
import { classifyQuery, pathFor, type ExplorerQuery } from './search';
import { localeDateTime } from '@intafaced/i18n/display';

export function ChainHome({ chain }: { chain: ChainRef }) {
  const { language } = usePreferences();
  const { t, renderedLocale } = explorerCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createExplorerApi(transport), [transport]);
  const chainId = chain.status === 'ready' ? chain.chainId : null;
  const network = chainId === null ? null : networkLabel(chainId).name;
  return (
    <>
      <p className="lt-hint" data-testid="chain-intachain">
        {network ? t('intachainLine', { network }) : t('intachainLineUnknown')}
      </p>
      <ExplorerSearch api={api} chain={chain} t={t} />
      <LatestBlocks api={api} chain={chain} locale={renderedLocale} t={t} />
      <Panel title={t('latestTxs')}>
        <TxTable api={api} chain={chain} label={t('latestTxs')} emptyWords={t('txsNone', { network: network ?? '' })} t={t} />
      </Panel>
    </>
  );
}

function LatestBlocks({ api, chain, locale, t }: { api: ExplorerApi; chain: ChainRef; locale: string; t: ExplorerTranslate }) {
  const chainId = chain.status === 'ready' ? chain.chainId : null;
  const blocks = useResource<ExplorerBlocksPage | null>(
    (signal) => (chainId === null ? Promise.resolve({ ok: true, data: null }) : api.latestBlocks(chainId, signal)),
    `explorer:blocks:${chainId ?? 'none'}`,
  );
  const headers = [t('hdrBlock'), t('hdrTime'), t('hdrTxs'), t('hdrGas')];
  const when = (date: Date) => localeDateTime(date, { dateStyle: 'medium', timeStyle: 'short' }, locale);
  const { resource } = blocks;
  let body: ReactNode;
  let asOf: string | null = null;
  if (chain.status === 'failed')
    body = (
      <NoteRow span={headers.length}>
        <BlockerNote title={t('blocksChainUnknown')} />
      </NoteRow>
    );
  else if (chain.status === 'loading' || resource.status === 'loading')
    body = (
      <NoteRow span={headers.length}>
        <Loading label={t('latestBlocks')} />
      </NoteRow>
    );
  else if (resource.status === 'failed')
    body = (
      <NoteRow span={headers.length}>
        <BlockerNote
          title={t('blocksRefused', { reason: refusalWords(resource.failure, t) })}
          action={
            <Button tone="secondary" onClick={blocks.reload}>
              {t('retry')}
            </Button>
          }
        />
      </NoteRow>
    );
  else if (!resource.data || resource.data.rows.length === 0)
    body = (
      <NoteRow span={headers.length}>
        <BlockerNote title={t('blocksNone', { network: networkLabel(chainId).name })} />
      </NoteRow>
    );
  else {
    asOf = resource.data.asOf;
    body = resource.data.rows.map((row) => (
      <tr key={`${row.height}:${row.hash}`}>
        <th scope="row">
          {row.orphaned ? (
            <>
              {row.height} <Tag>{t('blockOrphaned', { reason: row.orphaned.reason })}</Tag>{' '}
              <span className="lt-hint">{short(row.hash)}</span>
            </>
          ) : (
            <a href={`/chain/blocks/${row.height}`}>{row.height}</a>
          )}
        </th>
        <td>{when(new Date(row.timestamp * 1000))}</td>
        <td className="lt-mono">{row.txCount}</td>
        <td className="lt-mono">{row.gasUsed}</td>
      </tr>
    ));
  }
  return (
    <Panel title={t('latestBlocks')}>
      {asOf && <p className="lt-hint">{t('blocksAsOf', { time: when(new Date(asOf)) })}</p>}
      <DataTable label={t('latestBlocks')} headers={headers}>
        {body}
      </DataTable>
    </Panel>
  );
}

function searchedNetworks(chainId: number | null, elsewhere: readonly number[], t: ExplorerTranslate): { chainId: number; name: string }[] {
  const ids: number[] = [];
  for (const id of [chainId, ...Object.keys(KNOWN_NETWORKS).map(Number), ...elsewhere]) if (id !== null && !ids.includes(id)) ids.push(id);
  return ids.map((id) => {
    const label = networkLabel(id);
    return { chainId: id, name: label.known ? label.name : t('networkUnrecognised', { id: String(id) }) };
  });
}

type NetworkAnswer =
  | { chainId: number; name: string; state: 'checking' }
  | { chainId: number; name: string; state: 'found'; tx: ExplorerTx }
  | { chainId: number; name: string; state: 'found_elsewhere'; status: string; height: number | null }
  | { chainId: number; name: string; state: 'not_found' }
  | { chainId: number; name: string; state: 'not_checked'; reason: string };

type ElsewhereAnswer = ExplorerTxNetworks['networks'][number];

function elsewhereReason(code: string, t: ExplorerTranslate): string {
  if (code === 'indexer.chain_id_mismatch') return t('reasonWrongChain');
  if (code === 'indexer.chain_unreachable') return t('reasonNodeNoAnswer');
  return t('reasonNodeRefused');
}

function elsewhereAnswer(network: { chainId: number; name: string }, answer: ElsewhereAnswer, t: ExplorerTranslate): NetworkAnswer {
  if (answer.state === 'not_found') return { ...network, state: 'not_found' };
  if (answer.state === 'not_checked') return { ...network, state: 'not_checked', reason: elsewhereReason(answer.code, t) };
  const status = answer.pending
    ? t('txPending')
    : answer.status === 'success'
      ? t('txSuccess')
      : answer.status === 'failed'
        ? t('txReverted')
        : t('txOutcomeUnread');
  return { ...network, state: 'found_elsewhere', status, height: answer.blockHeight };
}

function answerOf<T>(resource: Resource<T>): ApiResult<T> | null {
  if (resource.status === 'ready') return { ok: true, data: resource.data };
  return resource.status === 'failed' ? resource.failure : null;
}

function ExplorerSearch({ api, chain, t }: { api: ExplorerApi; chain: ChainRef; t: ExplorerTranslate }) {
  const chainId = chain.status === 'ready' ? chain.chainId : null;
  const [text, setText] = useState('');
  const [searched, setSearched] = useState<{ hash: string; attempt: number } | null>(null);
  const attempts = useRef(0);
  const listId = useId();
  const query = classifyQuery(text);

  const lookup = answerOf(
    useResource(
      (signal) => (searched !== null && chainId !== null ? api.tx(chainId, searched.hash, signal) : held<ExplorerTx>()),
      `explorer:tx:${searched?.attempt ?? ''}:${searched?.hash ?? ''}:${chainId ?? ''}`,
    ).resource,
  );

  const current = answerOf(
    useResource(
      (signal) => (searched !== null ? api.txNetworks(searched.hash, signal) : held<ExplorerTxNetworks>()),
      `explorer:tx-networks:${searched?.attempt ?? ''}:${searched?.hash ?? ''}`,
    ).resource,
  );
  const elsewhereIds = current?.ok ? current.data.networks.map((answer) => answer.chainId) : [];

  const answers: NetworkAnswer[] | null =
    searched === null
      ? null
      : searchedNetworks(chainId, elsewhereIds, t).map((network): NetworkAnswer => {
          if (chain.status === 'loading') return { ...network, state: 'checking' };
          if (network.chainId !== chainId) {
            if (current === null) return { ...network, state: 'checking' };
            if (!current.ok) return { ...network, state: 'not_checked', reason: refusalWords(current, t) };
            const answer = current.data.networks.find((item) => item.chainId === network.chainId);
            if (answer) return elsewhereAnswer(network, answer, t);
            if (chainId === null) return { ...network, state: 'not_checked', reason: t('reasonChainUnknown') };
            return { ...network, state: 'not_checked', reason: t('reasonOtherNetwork', { network: networkLabel(chainId).name }) };
          }
          if (!lookup) return { ...network, state: 'checking' };
          const result = lookup;
          if (result.ok) return { ...network, state: 'found', tx: result.data };
          if (isNotFound(result.code)) return { ...network, state: 'not_found' };
          return { ...network, state: 'not_checked', reason: refusalWords(result, t) };
        });

  function open() {
    const path = pathFor(query);
    if (path) navigate(path);
    else if (query.kind === 'tx') {
      attempts.current += 1;
      setSearched({ hash: query.value, attempt: attempts.current });
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    open();
  }
  const hasResults = query.kind !== 'empty';

  return (
    <Panel title={t('homeTitle')}>
      <form role="search" className="lt-toolbar" onSubmit={submit}>
        <input
          type="search"
          aria-label={t('searchLabel')}
          placeholder={t('searchPlaceholder')}
          value={text}
          {...(hasResults ? { 'aria-controls': listId } : {})}
          onChange={(event) => {
            setText(event.target.value);
            setSearched(null);
          }}
        />
        <Button type="submit" tone="secondary">
          {t('searchSubmit')}
        </Button>
      </form>
      {query.kind === 'text' ? (
        <TokenResults id={listId} api={api} chain={chain} symbol={query.value} t={t} />
      ) : (
        <SearchResults id={listId} query={query} onPick={open} t={t} />
      )}
      {answers && (
        <ul className="lt-rows" aria-label={t('networksSearched')}>
          {answers.map((network) => (
            <li key={network.chainId} data-state={network.state === 'found_elsewhere' ? 'found' : network.state}>
              {network.state === 'checking' && t('searchingNetwork', { network: network.name })}
              {network.state === 'found' && (
                <>
                  {t('networkFound', { network: network.name, status: txStatusWords(network.tx, t) })}{' '}
                  <a href={`/chain/tx/${network.tx.hash}`}>{t('openTx')}</a>
                </>
              )}
              {network.state === 'found_elsewhere' &&
                (network.height === null
                  ? t('networkFound', { network: network.name, status: network.status })
                  : t('networkFoundAt', { network: network.name, status: network.status, height: String(network.height) }))}
              {network.state === 'not_found' && t('networkNotFound', { network: network.name })}
              {network.state === 'not_checked' && t('networkNotChecked', { network: network.name, reason: network.reason })}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const SYMBOL_MAX_CHARS = 32;

function TokenResults({
  id,
  api,
  chain,
  symbol,
  t,
}: {
  id: string;
  api: ExplorerApi;
  chain: ChainRef;
  symbol: string;
  t: ExplorerTranslate;
}) {
  const chainId = chain.status === 'ready' ? chain.chainId : null;
  const settled = useDebouncedValue(symbol);
  const fits = Array.from(settled).length <= SYMBOL_MAX_CHARS;
  const tokens = useResource(
    (signal) =>
      chainId === null || !fits ? Promise.resolve({ ok: true as const, data: null }) : api.tokensBySymbol(chainId, settled, signal),
    `explorer:tokens:${chainId ?? 'none'}:${settled}`,
  );
  if (chain.status === 'failed') return <p className="lt-hint">{t('tokensChainUnknown')}</p>;
  const network = chainId === null ? '' : networkLabel(chainId).name;
  const { resource } = tokens;
  if (chain.status === 'loading' || settled !== symbol || resource.status === 'loading')
    return <p className="lt-hint">{t('tokensSearching', { network: network || '…' })}</p>;
  if (resource.status === 'failed') return <p className="lt-hint">{t('tokensRefused', { reason: refusalWords(resource.failure, t) })}</p>;
  const rows: readonly ExplorerToken[] = resource.data?.rows ?? [];
  if (rows.length === 0) return <p className="lt-hint">{t('tokensNone', { network, symbol })}</p>;
  return (
    <>
      <ul id={id} role="listbox" aria-label={t('resultsLabel')} className="lt-rows">
        {rows.map((token) => {
          const pick = () => navigate(`/chain/address/${token.address}`);
          return (
            <li
              key={token.address}
              role="option"
              aria-selected="false"
              tabIndex={0}
              data-kind="token"
              data-address={token.address.toLowerCase()}
              data-symbol={token.symbol ?? ''}
              onClick={pick}
              onKeyDown={(event) => {
                if (event.key === 'Enter') pick();
              }}
            >
              <Tag>{t('resultToken')}</Tag> <span>{token.symbol ?? t('tokenNoSymbol')}</span>
              {token.name && <span className="lt-hint"> {token.name}</span>} <span className="lt-mono">{token.address}</span>
            </li>
          );
        })}
      </ul>
      {resource.data?.more && <p className="lt-hint">{t('tokensMore')}</p>}
    </>
  );
}

function SearchResults({ id, query, onPick, t }: { id: string; query: ExplorerQuery; onPick: () => void; t: ExplorerTranslate }) {
  if (query.kind === 'empty' || query.kind === 'text') return null;
  const label = query.kind === 'address' ? t('resultAddress') : query.kind === 'tx' ? t('resultTx') : t('resultBlock');
  return (
    <ul id={id} role="listbox" aria-label={t('resultsLabel')} className="lt-rows">
      <li
        role="option"
        aria-selected="false"
        tabIndex={0}
        data-kind={query.kind}
        {...(query.kind === 'address' ? { 'data-address': query.value.toLowerCase() } : {})}
        onClick={onPick}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onPick();
        }}
      >
        <Tag>{label}</Tag> <span className="lt-mono">{query.kind === 'tx' ? short(query.value) : query.value}</span>
      </li>
    </ul>
  );
}
