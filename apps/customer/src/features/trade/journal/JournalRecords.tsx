import { useState, type ReactNode } from 'react';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { JournalView, useJournalRead } from './Journal';
import { lessonsOf } from './journal-records-math';
import { JournalConnect, JournalGroups, JournalHow, JournalPattern, JournalStrip } from './JournalPanes';
import { journalRecordsCopy } from './journal-records-copy';

export default function JournalRecords({ off, path }: { off: ReactNode; path: string }) {
  return (
    <VenueRecords room="journal" off={off}>
      {({ owner }) => (owner ? <Owned owner={owner} path={path} /> : <Unowned />)}
    </VenueRecords>
  );
}

function Wallet() {
  return (
    <div className="rec-wallet">
      <WalletBar />
    </div>
  );
}

function Unowned() {
  const { t } = journalRecordsCopy.useCopy();
  return (
    <RecordsFrame
      room="journal"
      sub={t('sub')}
      side={
        <>
          <Wallet />
          <JournalHow />
        </>
      }
    >
      <JournalConnect />
    </RecordsFrame>
  );
}

function Owned({ owner, path }: { owner: string; path: string }) {
  const { t } = journalRecordsCopy.useCopy();
  const read = useJournalRead(owner);
  const [side, setSide] = useState<HTMLElement | null>(null);
  const journal = read.data;
  const lessons = journal && journal.trades.length ? lessonsOf(journal.trades) : null;
  return (
    <RecordsFrame
      room="journal"
      sub={t('sub')}
      side={
        <div className="rec-side" ref={setSide}>
          <div className="rec-side-idle">
            {lessons ? <JournalPattern lessons={lessons} /> : null}
            <JournalHow />
          </div>
          <Wallet />
        </div>
      }
    >
      {lessons && journal ? <JournalStrip lessons={lessons} journal={journal} /> : null}
      <div className="rec-fill rec-journal">
        <JournalView owner={owner} path={path} records={{ read, side }} />
      </div>
      {lessons ? <JournalGroups lessons={lessons} /> : null}
    </RecordsFrame>
  );
}
