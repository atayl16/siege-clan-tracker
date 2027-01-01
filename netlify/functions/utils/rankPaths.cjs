/**
 * The clan's two rank paths, for working out a member's rank on the server.
 *
 * Same ranks as src/utils/rankUtils.js, which is an ES module these CommonJS
 * functions cannot require. __tests__/rankPaths.test.js compares the two, so
 * a threshold changed in only one of them fails the tests.
 */

const MAX_TOTAL_LEVEL = 2376;

const PATHS = {
  skiller: {
    label: 'Skiller Path',
    unit: 'clan XP',
    ranks: [
      ['Opal', 0],
      ['Sapphire', 3000000],
      ['Emerald', 8000000],
      ['Ruby', 15000000],
      ['Diamond', 40000000],
      ['Dragonstone', 90000000],
      ['Onyx', 150000000],
      ['Zenyte', 500000000],
      ['Maxed', null], // given for total level, not clan XP
    ],
  },
  fighter: {
    label: 'Combat Path',
    unit: 'EHB',
    ranks: [
      ['Mentor', 0],
      ['Prefect', 100],
      ['Leader', 300],
      ['Supervisor', 500],
      ['Superior', 700],
      ['Executive', 900],
      ['Senator', 1100],
      ['Monarch', 1300],
      ['TzKal', 1500],
    ],
  },
};

const roleHas = (womrole, name) => String(womrole || '').toLowerCase().includes(name.toLowerCase());

/** "skiller", "fighter", or null for a role on neither path, such as general. */
function rankPathOf(womrole) {
  return Object.keys(PATHS).find((path) => PATHS[path].ranks.some(([name]) => roleHas(womrole, name))) ?? null;
}

/** The rank in a member's role, as written in game ("TzKal"), or null. */
function heldRank(womrole) {
  const path = rankPathOf(womrole);
  return path && PATHS[path].ranks.find(([name]) => roleHas(womrole, name))[0];
}

/** What a member has towards a path's ranks: clan XP or EHB. */
function pathValue(member, path) {
  return path === 'skiller'
    ? Math.max(0, (parseInt(member.current_xp, 10) || 0) - (parseInt(member.first_xp, 10) || 0))
    : Math.max(0, Number(member.ehb) || 0);
}

/** The rank a member would start at if they joined this path today. */
function earnedRank(member, path) {
  if (path === 'skiller' && (parseInt(member.current_lvl, 10) || 0) >= MAX_TOTAL_LEVEL) return 'Maxed';
  const value = pathValue(member, path);
  return PATHS[path].ranks.filter(([, at]) => at !== null && value >= at).at(-1)[0];
}

module.exports = { PATHS, MAX_TOTAL_LEVEL, rankPathOf, heldRank, pathValue, earnedRank };
