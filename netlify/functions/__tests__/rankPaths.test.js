import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { RANK_PATHS, MAX_TOTAL_LEVEL as SITE_MAX, SKILLER_RANKS, FIGHTER_RANKS, rankPathOf, standingOnPath } from '../../../src/utils/rankUtils.js';
import { SWITCH_WAIT_DAYS } from '../../../src/hooks/usePathSwitch.js';

const require = createRequire(import.meta.url);
const server = require('../utils/rankPaths.cjs');
const { WAIT_DAYS } = require('../utils/pathSwitch.cjs');

/**
 * The rank paths exist twice, in an ES module for the site and in CommonJS
 * for the functions. What staff are told must be what the profile showed.
 */
describe('server rank paths match the site', () => {
  it('has the same paths, ranks and thresholds', () => {
    expect(Object.keys(server.PATHS)).toEqual(Object.keys(RANK_PATHS));
    for (const path of Object.keys(RANK_PATHS)) expect(server.PATHS[path].label).toBe(RANK_PATHS[path].label);
    const site = (ranks) => ranks.map(({ name, range }) => [name, range ? range[0] : null]);
    expect(server.PATHS.skiller.ranks).toEqual(site(SKILLER_RANKS));
    expect(server.PATHS.fighter.ranks).toEqual(site(FIGHTER_RANKS));
    expect(server.MAX_TOTAL_LEVEL).toBe(SITE_MAX);
    expect(WAIT_DAYS).toBe(SWITCH_WAIT_DAYS);
  });

  it('puts every role on the same path', () => {
    const roles = [...RANK_PATHS.skiller.names, ...RANK_PATHS.fighter.names].map((r) => r.toLowerCase());
    for (const role of [...roles, 'owner', 'deputy_owner', 'general', 'captain', null]) {
      expect(server.rankPathOf(role)).toBe(rankPathOf(role));
    }
    expect(server.heldRank('tzkal')).toBe('TzKal');
    expect(server.heldRank('general')).toBeNull();
  });

  it('gives the same rank either side of every threshold', () => {
    const members = [
      ...SKILLER_RANKS.filter((r) => r.range).flatMap(({ range }) => [range[0] - 1, range[0]]).map((xp) => ({ womrole: 'mentor', first_xp: 1000, current_xp: 1000 + xp })),
      { womrole: 'mentor', current_lvl: 2375 },
      { womrole: 'mentor', current_lvl: 2376 },
    ];
    for (const m of members) expect(server.earnedRank(m, 'skiller'), JSON.stringify(m)).toBe(standingOnPath(m, 'skiller').rank);
    for (const { range } of FIGHTER_RANKS) {
      for (const ehb of [range[0] - 0.5, range[0]]) {
        const m = { womrole: 'opal', ehb };
        expect(server.earnedRank(m, 'fighter'), String(ehb)).toBe(standingOnPath(m, 'fighter').rank);
      }
    }
  });
});
