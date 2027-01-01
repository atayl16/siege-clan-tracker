/**
 * Tests for Rank Calculation Utilities
 *
 * These tests cover all rank calculation logic including:
 * - Skiller ranks (XP-based): Opal → Zenyte + Maxed (9 ranks)
 * - Fighter ranks (EHB-based): Mentor → TzKal (9 ranks)
 * - Rank progression calculations
 * - Member rank update detection
 */

import { describe, it, expect } from 'vitest';
import {
  SKILLER_RANKS,
  FIGHTER_RANKS,
  SKILLER_RANK_NAMES,
  FIGHTER_RANK_NAMES,
  safeFormat,
  safeParseInt,
  calculateNextLevel,
  calculateAppropriateRank,
  memberNeedsRankUpdate,
  rankPromotionFor,
  rankPathOf,
  standingOnPath,
} from '../rankUtils';

describe('Rank Constants', () => {
  it('defines 9 skiller ranks', () => {
    expect(SKILLER_RANKS).toHaveLength(9);
    expect(SKILLER_RANK_NAMES).toHaveLength(9);
  });

  it('defines 9 fighter ranks', () => {
    expect(FIGHTER_RANKS).toHaveLength(9);
    expect(FIGHTER_RANK_NAMES).toHaveLength(9);
  });

  it('has correct skiller rank order', () => {
    const expected = ["Opal", "Sapphire", "Emerald", "Ruby", "Diamond", "Dragonstone", "Onyx", "Zenyte", "Maxed"];
    expect(SKILLER_RANK_NAMES).toEqual(expected);
  });

  it('has correct fighter rank order', () => {
    const expected = ["Mentor", "Prefect", "Leader", "Supervisor", "Superior", "Executive", "Senator", "Monarch", "TzKal"];
    expect(FIGHTER_RANK_NAMES).toEqual(expected);
  });
});

describe('safeFormat', () => {
  it('formats numbers with locale separators', () => {
    expect(safeFormat(1000)).toBe('1,000');
    expect(safeFormat(1000000)).toBe('1,000,000');
  });

  it('handles null and undefined', () => {
    expect(safeFormat(null)).toBe('0');
    expect(safeFormat(undefined)).toBe('0');
  });

  it('handles zero', () => {
    expect(safeFormat(0)).toBe('0');
  });

  it('handles decimal numbers', () => {
    expect(safeFormat(1234.56)).toBe('1,234.56');
  });
});

describe('safeParseInt', () => {
  it('parses valid integers', () => {
    expect(safeParseInt('123')).toBe(123);
    expect(safeParseInt('1000000')).toBe(1000000);
  });

  it('handles null and undefined', () => {
    expect(safeParseInt(null)).toBe(0);
    expect(safeParseInt(undefined)).toBe(0);
  });

  it('handles empty string', () => {
    expect(safeParseInt('')).toBe(0);
  });

  it('handles invalid values', () => {
    expect(safeParseInt('abc')).toBe(0);
    expect(safeParseInt('12abc')).toBe(12); // parseInt behavior
  });

  it('handles numbers passed as numbers', () => {
    expect(safeParseInt(123)).toBe(123);
  });
});

describe('calculateAppropriateRank - Skiller Ranks', () => {
  it('returns Opal for 0-3M clan XP', () => {
    const member = {
      womrole: 'Opal',
      current_xp: 5000000,
      first_xp: 3000000, // 2M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Opal');
  });

  it('returns Sapphire for 3M-8M clan XP', () => {
    const member = {
      womrole: 'Sapphire',
      current_xp: 10000000,
      first_xp: 5000000, // 5M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Sapphire');
  });

  it('returns Emerald for 8M-15M clan XP', () => {
    const member = {
      womrole: 'Emerald',
      current_xp: 20000000,
      first_xp: 10000000, // 10M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Emerald');
  });

  it('returns Ruby for 15M-40M clan XP', () => {
    const member = {
      womrole: 'Ruby',
      current_xp: 35000000,
      first_xp: 10000000, // 25M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Ruby');
  });

  it('returns Diamond for 40M-90M clan XP', () => {
    const member = {
      womrole: 'Diamond',
      current_xp: 100000000,
      first_xp: 50000000, // 50M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Diamond');
  });

  it('returns Dragonstone for 90M-150M clan XP', () => {
    const member = {
      womrole: 'Dragonstone',
      current_xp: 200000000,
      first_xp: 100000000, // 100M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Dragonstone');
  });

  it('returns Onyx for 150M-500M clan XP', () => {
    const member = {
      womrole: 'Onyx',
      current_xp: 300000000,
      first_xp: 100000000, // 200M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Onyx');
  });

  it('returns Zenyte for 500M+ clan XP', () => {
    const member = {
      womrole: 'Zenyte',
      current_xp: 600000000,
      first_xp: 0, // 600M clan XP
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Zenyte');
  });

  describe('Boundary Cases - Skiller', () => {
    it('returns Opal at exactly 0 XP', () => {
      const member = { womrole: 'Opal', current_xp: 0, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Opal');
    });

    it('returns Sapphire at exactly 3M clan XP', () => {
      const member = { womrole: 'Sapphire', current_xp: 3000000, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Sapphire');
    });

    it('returns Emerald at exactly 8M clan XP', () => {
      const member = { womrole: 'Emerald', current_xp: 8000000, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Emerald');
    });

    it('returns Ruby at exactly 15M clan XP', () => {
      const member = { womrole: 'Ruby', current_xp: 15000000, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Ruby');
    });

    it('returns Zenyte at exactly 500M clan XP', () => {
      const member = { womrole: 'Zenyte', current_xp: 500000000, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Zenyte');
    });
  });
});

describe('calculateAppropriateRank - Fighter Ranks', () => {
  it('returns Mentor for 0-100 EHB', () => {
    const member = {
      womrole: 'Mentor',
      current_xp: 0,
      first_xp: 0,
      ehb: 50
    };
    expect(calculateAppropriateRank(member)).toBe('Mentor');
  });

  it('returns Prefect for 100-300 EHB', () => {
    const member = {
      womrole: 'Prefect',
      current_xp: 0,
      first_xp: 0,
      ehb: 200
    };
    expect(calculateAppropriateRank(member)).toBe('Prefect');
  });

  it('returns Leader for 300-500 EHB', () => {
    const member = {
      womrole: 'Leader',
      current_xp: 0,
      first_xp: 0,
      ehb: 400
    };
    expect(calculateAppropriateRank(member)).toBe('Leader');
  });

  it('returns Supervisor for 500-700 EHB', () => {
    const member = {
      womrole: 'Supervisor',
      current_xp: 0,
      first_xp: 0,
      ehb: 600
    };
    expect(calculateAppropriateRank(member)).toBe('Supervisor');
  });

  it('returns Superior for 700-900 EHB', () => {
    const member = {
      womrole: 'Superior',
      current_xp: 0,
      first_xp: 0,
      ehb: 800
    };
    expect(calculateAppropriateRank(member)).toBe('Superior');
  });

  it('returns Executive for 900-1100 EHB', () => {
    const member = {
      womrole: 'Executive',
      current_xp: 0,
      first_xp: 0,
      ehb: 1000
    };
    expect(calculateAppropriateRank(member)).toBe('Executive');
  });

  it('returns Senator for 1100-1300 EHB', () => {
    const member = {
      womrole: 'Senator',
      current_xp: 0,
      first_xp: 0,
      ehb: 1200
    };
    expect(calculateAppropriateRank(member)).toBe('Senator');
  });

  it('returns Monarch for 1300-1500 EHB', () => {
    const member = {
      womrole: 'Monarch',
      current_xp: 0,
      first_xp: 0,
      ehb: 1400
    };
    expect(calculateAppropriateRank(member)).toBe('Monarch');
  });

  it('returns TzKal for 1500+ EHB', () => {
    const member = {
      womrole: 'TzKal',
      current_xp: 0,
      first_xp: 0,
      ehb: 2000
    };
    expect(calculateAppropriateRank(member)).toBe('TzKal');
  });

  describe('Boundary Cases - Fighter', () => {
    it('returns Mentor at exactly 0 EHB', () => {
      const member = { womrole: 'Mentor', current_xp: 0, first_xp: 0, ehb: 0 };
      expect(calculateAppropriateRank(member)).toBe('Mentor');
    });

    it('returns Prefect at exactly 100 EHB', () => {
      const member = { womrole: 'Prefect', current_xp: 0, first_xp: 0, ehb: 100 };
      expect(calculateAppropriateRank(member)).toBe('Prefect');
    });

    it('returns Leader at exactly 300 EHB', () => {
      const member = { womrole: 'Leader', current_xp: 0, first_xp: 0, ehb: 300 };
      expect(calculateAppropriateRank(member)).toBe('Leader');
    });

    it('returns TzKal at exactly 1500 EHB', () => {
      const member = { womrole: 'TzKal', current_xp: 0, first_xp: 0, ehb: 1500 };
      expect(calculateAppropriateRank(member)).toBe('TzKal');
    });
  });
});

describe('calculateAppropriateRank - Edge Cases', () => {
  it('handles null member', () => {
    expect(calculateAppropriateRank(null)).toBe(null);
  });

  it('handles undefined member', () => {
    expect(calculateAppropriateRank(undefined)).toBe(null);
  });

  it('handles null XP values for skiller', () => {
    const member = {
      womrole: 'Opal',
      current_xp: null,
      first_xp: null,
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Opal');
  });

  it('handles null EHB for fighter', () => {
    const member = {
      womrole: 'Mentor',
      current_xp: 0,
      first_xp: 0,
      ehb: null
    };
    expect(calculateAppropriateRank(member)).toBe('Mentor');
  });

  it('handles string XP values', () => {
    const member = {
      womrole: 'Ruby',
      current_xp: '20000000',
      first_xp: '5000000',
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe('Ruby');
  });

  it('handles string EHB values', () => {
    const member = {
      womrole: 'Leader',
      current_xp: 0,
      first_xp: 0,
      ehb: '400'
    };
    expect(calculateAppropriateRank(member)).toBe('Leader');
  });

  it('handles missing womrole', () => {
    const member = {
      womrole: null,
      current_xp: 10000000,
      first_xp: 0,
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe(null);
  });

  it('handles unknown womrole', () => {
    const member = {
      womrole: 'Unknown Rank',
      current_xp: 10000000,
      first_xp: 0,
      ehb: 0
    };
    expect(calculateAppropriateRank(member)).toBe(null);
  });
});

describe('calculateNextLevel - Skiller', () => {
  it('calculates XP to next rank for Opal', () => {
    const member = {
      womrole: 'Opal',
      current_xp: 2000000,
      first_xp: 0,
      ehb: 0
    };
    // Opal range is 0-3M, member has 2M, needs 1M more
    expect(calculateNextLevel(member)).toBe(1000000);
  });

  it('calculates XP to next rank for Sapphire', () => {
    const member = {
      womrole: 'Sapphire',
      current_xp: 5000000,
      first_xp: 0,
      ehb: 0
    };
    // Sapphire range is 3M-8M, member has 5M, needs 3M more
    expect(calculateNextLevel(member)).toBe(3000000);
  });

  it('returns 0 for max rank (Zenyte)', () => {
    const member = {
      womrole: 'Zenyte',
      current_xp: 600000000,
      first_xp: 0,
      ehb: 0
    };
    expect(calculateNextLevel(member)).toBe(0);
  });

  it('handles member at exact threshold', () => {
    const member = {
      womrole: 'Sapphire',
      current_xp: 3000000,
      first_xp: 0,
      ehb: 0
    };
    // At exactly 3M (start of Sapphire), needs 5M to reach 8M
    expect(calculateNextLevel(member)).toBe(5000000);
  });
});

describe('calculateNextLevel - Fighter', () => {
  it('calculates EHB to next rank for Mentor', () => {
    const member = {
      womrole: 'Mentor',
      current_xp: 0,
      first_xp: 0,
      ehb: 50
    };
    // Mentor range is 0-100, member has 50, needs 50 more
    expect(calculateNextLevel(member)).toBe(50);
  });

  it('calculates EHB to next rank for Prefect', () => {
    const member = {
      womrole: 'Prefect',
      current_xp: 0,
      first_xp: 0,
      ehb: 200
    };
    // Prefect range is 100-300, member has 200, needs 100 more
    expect(calculateNextLevel(member)).toBe(100);
  });

  it('returns 0 for max rank (TzKal)', () => {
    const member = {
      womrole: 'TzKal',
      current_xp: 0,
      first_xp: 0,
      ehb: 2000
    };
    expect(calculateNextLevel(member)).toBe(0);
  });
});

describe('calculateNextLevel - Edge Cases', () => {
  it('handles null member', () => {
    expect(calculateNextLevel(null)).toBe(0);
  });

  it('handles undefined member', () => {
    expect(calculateNextLevel(undefined)).toBe(0);
  });

  it('handles member with no role', () => {
    const member = {
      womrole: '',
      current_xp: 10000000,
      first_xp: 0,
      ehb: 0
    };
    expect(calculateNextLevel(member)).toBe(0);
  });

  it('handles unknown rank type', () => {
    const member = {
      womrole: 'Unknown',
      current_xp: 10000000,
      first_xp: 0,
      ehb: 100
    };
    expect(calculateNextLevel(member)).toBe(0);
  });
});

describe('memberNeedsRankUpdate - Skiller', () => {
  it('returns true when Opal should be Sapphire', () => {
    const member = {
      womrole: 'Opal',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 5000000, // 5M clan XP = should be Sapphire
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });

  it('returns false when rank is correct', () => {
    const member = {
      womrole: 'Sapphire',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 5000000, // 5M clan XP = Sapphire is correct
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('returns true when Ruby should be Diamond', () => {
    const member = {
      womrole: 'Ruby',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 50000000, // 50M clan XP = should be Diamond
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });

  it('returns false when Zenyte is at max', () => {
    const member = {
      womrole: 'Zenyte',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 600000000, // 600M = Zenyte is correct
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('recognizes Maxed as a valid skiller rank', () => {
    const member = {
      womrole: 'Maxed',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 600000000,
      ehb: 0
    };
    // Maxed is a special rank based on total level, not XP progression
    // The function should recognize it as a valid skiller rank
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });
});

describe('memberNeedsRankUpdate - Fighter', () => {
  it('returns true when Mentor should be Prefect', () => {
    const member = {
      womrole: 'Mentor',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 0,
      ehb: 150 // 150 EHB = should be Prefect
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });

  it('returns false when rank is correct', () => {
    const member = {
      womrole: 'Leader',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 0,
      ehb: 400 // 400 EHB = Leader is correct
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('returns true when Executive should be Senator', () => {
    const member = {
      womrole: 'Executive',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 0,
      ehb: 1150 // 1150 EHB = should be Senator
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });
});

describe('memberNeedsRankUpdate - Edge Cases', () => {
  it('returns false for null member', () => {
    expect(memberNeedsRankUpdate(null)).toBe(false);
  });

  it('returns false for undefined member', () => {
    expect(memberNeedsRankUpdate(undefined)).toBe(false);
  });

  it('returns false for hidden member', () => {
    const member = {
      womrole: 'Opal',
      wom_id: 123,
      hidden: true,
      first_xp: 0,
      current_xp: 10000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('returns false for member without wom_id', () => {
    const member = {
      womrole: 'Opal',
      wom_id: null,
      hidden: false,
      first_xp: 0,
      current_xp: 10000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('returns false for member without womrole', () => {
    const member = {
      womrole: null,
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 10000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('returns false for unknown rank type', () => {
    const member = {
      womrole: 'Unknown Rank',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 10000000,
      ehb: 100
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('handles string values for XP', () => {
    const member = {
      womrole: 'Opal',
      wom_id: 123,
      hidden: false,
      first_xp: '0',
      current_xp: '5000000',
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });

  it('handles string values for EHB', () => {
    const member = {
      womrole: 'Mentor',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 0,
      ehb: '150'
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });
});

describe('memberNeedsRankUpdate - Case Sensitivity', () => {
  it('handles lowercase womrole', () => {
    const member = {
      womrole: 'opal',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 5000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(true);
  });

  it('handles uppercase womrole', () => {
    const member = {
      womrole: 'SAPPHIRE',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 5000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });

  it('handles mixed case womrole', () => {
    const member = {
      womrole: 'RuBy',
      wom_id: 123,
      hidden: false,
      first_xp: 0,
      current_xp: 20000000,
      ehb: 0
    };
    expect(memberNeedsRankUpdate(member)).toBe(false);
  });
});

describe('rankPromotionFor: ranks only go up', () => {
  it('suggests the rank a fighter has earned above their current one', () => {
    expect(rankPromotionFor({ womrole: 'Leader', ehb: 512.4 })).toEqual({ rank: 'supervisor', type: 'fighter' });
  });

  it('never suggests moving a fighter down after WOM lowers their EHB', () => {
    // Promoted to Supervisor at 500+ EHB; a rate change took them to 480.
    expect(rankPromotionFor({ womrole: 'Supervisor', ehb: 480 })).toBeNull();
    expect(memberNeedsRankUpdate({ wom_id: 1, womrole: 'Supervisor', ehb: 480 })).toBe(false);
  });

  it('never suggests moving a skiller down either', () => {
    expect(rankPromotionFor({ womrole: 'Diamond', current_xp: 30000000, first_xp: 0 })).toBeNull();
  });

  it('suggests a skiller promotion, and can skip ranks', () => {
    expect(rankPromotionFor({ womrole: 'Emerald', current_xp: 95000000, first_xp: 5000000 })).toEqual({
      rank: 'dragonstone',
      type: 'skiller',
    });
  });

  it('leaves Maxed, a correct rank, and unknown roles alone', () => {
    expect(rankPromotionFor({ womrole: 'Maxed', current_xp: 900000000, first_xp: 0 })).toBeNull();
    expect(rankPromotionFor({ womrole: 'Executive', ehb: 950 })).toBeNull();
    expect(rankPromotionFor({ womrole: 'recruit', ehb: 2000 })).toBeNull();
    expect(rankPromotionFor({ womrole: null })).toBeNull();
  });
});

describe('rankPathOf', () => {
  it('tells the two paths apart, whatever the case', () => {
    expect(rankPathOf('ruby')).toBe('skiller');
    expect(rankPathOf('Maxed')).toBe('skiller');
    expect(rankPathOf('tzkal')).toBe('fighter');
  });

  it('is null for staff roles and missing ones', () => {
    for (const role of ['owner', 'deputy_owner', 'general', 'captain', '', null, undefined]) {
      expect(rankPathOf(role)).toBeNull();
    }
  });
});

describe('standingOnPath', () => {
  const ruby = { womrole: 'ruby', first_xp: 40000000, current_xp: 65000000, current_lvl: 1950, ehb: 312.4 };

  it('measures progress towards the rank above the one held', () => {
    expect(standingOnPath(ruby, 'skiller')).toEqual({
      rank: 'Ruby',
      earned: null,
      next: { rank: 'Diamond', unit: 'clan XP', value: 25000000, at: 40000000, remaining: 15000000, percent: 62.5 },
    });
  });

  it('gives the rank they would start at on the other path', () => {
    const { rank, earned, next } = standingOnPath(ruby, 'fighter');
    expect(rank).toBe('Leader');
    expect(earned).toBeNull();
    expect(next).toMatchObject({ rank: 'Supervisor', unit: 'EHB', at: 500 });
    expect(next.remaining).toBeCloseTo(187.6);
  });

  it('names a rank earned but not given yet, and aims for the one after it', () => {
    const { rank, earned, next } = standingOnPath({ ...ruby, current_xp: 131000000 }, 'skiller');
    expect(rank).toBe('Ruby');
    expect(earned).toBe('Dragonstone');
    expect(next).toMatchObject({ rank: 'Onyx', remaining: 59000000 });
  });

  it('never moves someone down when their EHB falls short of the rank they hold', () => {
    const { rank, earned, next } = standingOnPath({ womrole: 'superior', ehb: 640 }, 'fighter');
    expect(rank).toBe('Superior');
    expect(earned).toBeNull();
    expect(next).toMatchObject({ rank: 'Executive', value: 640, remaining: 260 });
  });

  it('counts total level, not XP, towards Maxed', () => {
    const zenyte = { womrole: 'zenyte', first_xp: 0, current_xp: 600000000, current_lvl: 2277 };
    expect(standingOnPath(zenyte, 'skiller').next).toMatchObject({ rank: 'Maxed', unit: 'total level', remaining: 99 });
    // Maxed needs no clan XP at all.
    expect(standingOnPath({ womrole: 'mentor', current_lvl: 2376 }, 'skiller')).toMatchObject({ rank: 'Maxed', next: null });
  });

  it('has nothing next at the top of a path', () => {
    expect(standingOnPath({ womrole: 'tzkal', ehb: 2000 }, 'fighter')).toEqual({ rank: 'TzKal', earned: null, next: null });
    expect(standingOnPath({ womrole: 'maxed', current_lvl: 2376 }, 'skiller').next).toBeNull();
  });

  it('starts at the bottom with no stats, or XP below where they joined', () => {
    expect(standingOnPath({}, 'fighter').rank).toBe('Mentor');
    const fell = standingOnPath({ womrole: 'opal', first_xp: 500, current_xp: 100 }, 'skiller');
    expect(fell).toMatchObject({ rank: 'Opal', next: { value: 0, percent: 0 } });
  });
});
