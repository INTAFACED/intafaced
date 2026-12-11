import './algo.css';
import type { ReactNode } from 'react';
import { AlgoHome } from './AlgoHome';
import { StrategiesRoom } from './StrategiesRoom';
import { LimitsRoom } from './LimitsRoom';
import { limitsCopy } from './limits-copy';
import { StrategyPage } from './StrategyPage';
import { SharedRoom } from './SharedRooms';
import { SharedStrategy } from './SharedStrategyRoom';
import { teamCopy } from './team-copy';
import { LibraryRoom } from './LibraryRooms';
import { ListingRoom } from './ListingRoom';
import { libraryCopy } from './library-copy';
import { LiveRun } from './LiveRun';
import { LiveRunsRoom } from './live-runs/LiveRunsRoom';
import { liveRunCopy } from './live-run-copy';
import { EditorRoom, OptimiseRoom, TesterRoom } from './PreviewRooms';
import { previewCopy } from './preview-copy';
import { strategyPageCopy } from './strategy-page-copy';
import { strategiesCopy } from './strategies-copy';
import { algoCopy } from './algo-copy';
import { LakeRoom } from './LakeRoom';
import { researchCopy } from './research-copy';

export interface QuantRoute {
  title: ReactNode;
  description: ReactNode;
  content: ReactNode;
  bare?: true;
}

export function quantRoute(pathname: string, paper: boolean, userId: string | null): QuantRoute | null {
  if (pathname === '/quant') {
    return {
      title: algoCopy.t('title'),
      description: algoCopy.t('description'),
      content: <AlgoHome key={userId ?? 'anonymous'} paper={paper} />,
    };
  }
  const strategy = /^\/quant\/strategies\/([^/]+)$/.exec(pathname);
  if (strategy) {
    let strategyId = strategy[1]!;
    try {
      strategyId = decodeURIComponent(strategyId);
    } catch {
    }
    return {
      title: strategyPageCopy.t('roomTitle'),
      description: strategyPageCopy.t('description'),
      content: <StrategyPage key={`${userId ?? 'anonymous'}:${strategyId}`} strategyId={strategyId} paper={paper} />,
      bare: true,
    };
  }
  if (pathname === '/quant/shared') {
    return {
      title: teamCopy.t('sharedTitle'),
      description: teamCopy.t('sharedIntro'),
      content: <SharedRoom key={userId ?? 'anonymous'} paper={paper} />,
      bare: true,
    };
  }
  const shared = /^\/quant\/shared\/([^/]+)$/.exec(pathname);
  if (shared) {
    let strategyId = shared[1]!;
    try {
      strategyId = decodeURIComponent(strategyId);
    } catch {
    }
    return {
      title: teamCopy.t('sharedTitle'),
      description: teamCopy.t('sharedIntro'),
      content: <SharedStrategy key={`${userId ?? 'anonymous'}:${strategyId}`} strategyId={strategyId} paper={paper} />,
      bare: true,
    };
  }
  if (pathname === '/quant/library') {
    return {
      title: libraryCopy.t('libraryTitle'),
      description: libraryCopy.t('libraryIntro'),
      content: <LibraryRoom key={userId ?? 'anonymous'} paper={paper} />,
      bare: true,
    };
  }
  const listing = /^\/quant\/library\/([^/]+)$/.exec(pathname);
  if (listing) {
    let listingId = listing[1]!;
    try {
      listingId = decodeURIComponent(listingId);
    } catch {
    }
    return {
      title: libraryCopy.t('libraryTitle'),
      description: libraryCopy.t('libraryIntro'),
      content: <ListingRoom key={`${userId ?? 'anonymous'}:${listingId}`} listingId={listingId} paper={paper} />,
      bare: true,
    };
  }
  if (pathname === '/quant/live') {
    return {
      title: liveRunCopy.t('listTitle'),
      description: liveRunCopy.t('description'),
      content: <LiveRunsRoom key={userId ?? 'anonymous'} />,
      bare: true,
    };
  }
  const live = /^\/quant\/live\/([0-9a-fA-F-]{36})$/.exec(pathname);
  if (live) {
    return {
      title: liveRunCopy.t('roomTitle'),
      description: liveRunCopy.t('description'),
      content: <LiveRun key={`${userId ?? 'anonymous'}:${live[1]}`} runId={live[1]!.toLowerCase()} />,
    };
  }
  if (pathname === '/quant/editor' || pathname === '/quant/tester' || pathname === '/quant/optimise') {
    const room = pathname.slice('/quant/'.length) as 'editor' | 'tester' | 'optimise';
    const Room = room === 'editor' ? EditorRoom : room === 'tester' ? TesterRoom : OptimiseRoom;
    return {
      title: previewCopy.t(room === 'editor' ? 'editorTitle' : room === 'tester' ? 'testerTitle' : 'optimiseTitle'),
      description: previewCopy.t('sampleNote'),
      content: <Room key={userId ?? 'anonymous'} paper={paper} />,
    };
  }
  if (pathname === '/quant/data') {
    return {
      title: researchCopy.t('dataTitle'),
      description: researchCopy.t('dataIntro'),
      content: <LakeRoom key={userId ?? 'anonymous'} paper={paper} />,
      bare: true,
    };
  }
  if (pathname === '/quant/limits') {
    return {
      title: limitsCopy.t('title'),
      description: limitsCopy.t('description'),
      content: <LimitsRoom key={userId ?? 'anonymous'} paper={paper} />,
      bare: true,
    };
  }
  if (pathname === '/quant/strategies') {
    return {
      title: strategiesCopy.t('title'),
      description: strategiesCopy.t('description'),
      content: <StrategiesRoom key={userId ?? 'anonymous'} paper={paper} />,
      bare: true,
    };
  }
  return null;
}
