import { describe, expect, it } from 'vitest';
import { findRoom } from '../../../app/navigation';
import { moreCopy } from './copy';
import { TILES, visibleSections, web3TileBlockers } from './tiles';

describe('More tiles (UI-SPEC 5.11, IA-SPEC 1.4)', () => {
  it('names on each Web3 tile the blockers its room stands behind, from the blocker engine, never "Parked"', () => {
    const line = (id: string) => {
      const tile = TILES.find((candidate) => candidate.id === id)!;
      expect(tile.line, id).toBeUndefined();
      expect(findRoom(tile.href)?.area).toBe('web3');
      expect(findRoom(tile.href)?.description).not.toMatch(/parked|not activated/i);
      return moreCopy.t('Blocked by', {
        blockers: web3TileBlockers(tile.web3!)
          .map((key) => moreCopy.t(key))
          .join(' · '),
      });
    };
    expect(line('dex')).toBe('Blocked: nothing submits trades · not audited');
    expect(line('chain')).toBe('Blocked: no chain service · not audited');
    expect(line('protocol')).toBe('Blocked: not audited · no bridge service');
    for (const id of ['dex', 'chain', 'protocol']) expect(line(id)).not.toMatch(/parked/i);
  });

  it('drops only a tile whose screen is hidden, and a section left empty; a blocked registry row stays', () => {
    const groups = visibleSections({ hidden: (path) => path === '/view' || path === '/uc/promotion' || path === '/campaigns' });
    expect(groups.map((group) => group.section)).not.toContain('Rewards');
    expect(groups.map((group) => group.section)).toContain('Help');
    expect(groups.find((group) => group.section === 'Account')!.tiles.map((tile) => tile.id)).toEqual([
      'account',
      'security',
      'verification',
      'notifications',
    ]);
  });
});
