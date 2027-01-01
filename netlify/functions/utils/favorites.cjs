/**
 * A member's favorite drop or milestone, one per character.
 *
 * Nothing here is free text. The member sends which drop or milestone they
 * picked, and its name and date are read back from RuneProfile or Wise Old
 * Man, so a favorite is always something the character really has. The two
 * things those sites cannot always say are the member's own, and the site
 * labels them so: the kill count, and the date when there is none on record.
 *
 * Kept free of request handling so it can be tested with stand-ins.
 */

const { ownedCharacter } = require('./ownedCharacter.cjs');
const { fetchAchievements } = require('./womPlayers.cjs');

const RUNEPROFILE_API = 'https://www.runeprofile.com/api/v1';
// RuneProfile asks callers to name the app; the same as in
// netlify/edge-functions/_shared/runeprofile.js.
const RUNEPROFILE_HEADERS = { 'User-Agent': 'siege-clan.com (OSRS clan site; https://www.siege-clan.com)' };
const DROP_TYPES = ['new_item_obtained', 'valuable_drop'];

const MAX_KC = 1000000; // also the check on member_favorites.kc
const OSRS_LAUNCH = Date.parse('2013-02-22T00:00:00Z');
// It is already tomorrow in the easternmost time zones.
const AHEAD_MS = 14 * 60 * 60 * 1000;

const MILESTONE_KINDS = {
  kills: 'Kill count milestone',
  experience: 'XP milestone',
  levels: 'Level milestone',
};

const COLUMNS = 'wom_id, kind, title, metric, source, achieved_at, date_by_member, kc, picked_at';

class FavoriteError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** GET a RuneProfile path. Null when it answers 404 (no such account). */
async function runeProfile(path, fetchImpl) {
  const unreachable = () => new FavoriteError('Could not check that with RuneProfile. Try again in a few minutes.', 502);
  let res;
  try {
    res = await fetchImpl(`${RUNEPROFILE_API}${path}`, { headers: RUNEPROFILE_HEADERS, signal: AbortSignal.timeout(6000) });
    if (res.ok) return await res.json();
  } catch (error) {
    console.error('favorite: RuneProfile request failed:', error?.message || error);
    throw unreachable();
  }
  await res.body?.cancel?.().catch(() => {});
  if (res.status === 404) return null;
  console.error('favorite: RuneProfile answered', res.status);
  throw unreachable();
}

/**
 * RuneProfile's "2026-12-28 03:12:26.767331" (UTC, no marker) as a Date, or
 * null for anything else.
 */
function activityTime(at) {
  const match = typeof at === 'string' && at.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?)Z?$/);
  const time = match ? new Date(`${match[1]}T${match[2]}Z`) : null;
  return time && !Number.isNaN(time.getTime()) ? time : null;
}

/** A date field's "2026-08-03" as midnight UTC, or null when left empty. */
function memberDate(date, now) {
  if (date === undefined || date === null || date === '') return null;
  const time = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? new Date(`${date}T00:00:00Z`) : null;
  const real = time && !Number.isNaN(time.getTime()) && time.toISOString().startsWith(date);
  if (!real || time.getTime() < OSRS_LAUNCH || time.getTime() > now + AHEAD_MS) {
    throw new FavoriteError('Check the date: it has to be between February 2013 and today.', 400);
  }
  return time;
}

function killCount(kc) {
  if (kc === undefined || kc === null || kc === '') return null;
  const count = Number(kc);
  if (!Number.isInteger(count) || count < 1 || count > MAX_KC) {
    throw new FavoriteError('The kill count has to be a whole number, 1 or more.', 400);
  }
  return count;
}

/** The date on record if there is one, or the member's own. */
const dated = (onRecord, own) => ({
  achieved_at: (onRecord ?? own)?.toISOString() ?? null,
  date_by_member: !onRecord && Boolean(own),
});

/**
 * A drop, checked against RuneProfile. With `at` it is one particular drop
 * from the character's activity; without, an item in their collection log
 * that RuneProfile has no date for.
 */
async function checkDrop({ member, pick, fetchImpl, now }) {
  const itemId = Number(pick.itemId);
  if (!Number.isInteger(itemId) || itemId <= 0) throw new FavoriteError('Choose a drop.', 400);
  const at = pick.at ? activityTime(pick.at) : null;
  if (pick.at && !at) throw new FavoriteError('Choose a drop.', 400);
  const own = at ? null : memberDate(pick.date, now);
  const kc = killCount(pick.kc);

  const account = `/accounts/${encodeURIComponent(member.name)}`;
  // RuneProfile filters to the millisecond but dates drops more finely, so
  // ask for the millisecond it falls in.
  const moment = at && new URLSearchParams({
    from: at.toISOString(),
    to: new Date(at.getTime() + 1).toISOString(),
    activityTypes: DROP_TYPES.join(','),
    limit: '50',
  });
  const [log, recent] = await Promise.all([
    runeProfile(`${account}/collection-log`, fetchImpl),
    moment ? runeProfile(`${account}/activities?${moment}`, fetchImpl) : null,
  ]);

  const drop = (recent?.activities ?? []).find(
    (a) => DROP_TYPES.includes(a.type) && a.createdAt === pick.at && a.data?.itemId === itemId
  );
  const entries = (log?.tabs ?? [])
    .flatMap((tab) => tab.pages ?? [])
    .flatMap((page) => (page.items ?? []).filter((i) => i.id === itemId).map((i) => ({ ...i, page: page.name })));

  const has = at ? Boolean(drop) : entries.some((entry) => entry.quantity > 0);
  const title = drop?.enriched?.itemName ?? entries[0]?.name;
  if (!has || !title) {
    throw new FavoriteError(`RuneProfile no longer shows that drop for ${member.name}. Pick it again.`, 409);
  }
  const source = pick.source || null;
  if (source && !entries.some((entry) => entry.page === source)) {
    throw new FavoriteError(`${title} does not come from there. Pick it again.`, 400);
  }
  return { kind: 'drop', title, metric: null, source, kc, ...dated(at, own) };
}

/** A milestone, checked against Wise Old Man. */
async function checkMilestone({ member, pick, fetchImpl, now, womApiKey }) {
  if (typeof pick.name !== 'string' || typeof pick.metric !== 'string') {
    throw new FavoriteError('Choose a milestone.', 400);
  }
  const own = memberDate(pick.date, now);
  const all = await fetchAchievements(member.wom_id, { apiKey: womApiKey, fetchImpl });
  if (!all) throw new FavoriteError('Could not check that with Wise Old Man. Try again in a few minutes.', 502);
  const found = all.find((a) => a.name === pick.name && a.metric === pick.metric);
  if (!found) throw new FavoriteError(`Wise Old Man no longer shows that milestone for ${member.name}. Pick it again.`, 409);

  // WOM dates a milestone from before it tracked the player as 1970.
  const reached = new Date(found.createdAt);
  return {
    kind: 'milestone',
    title: found.name,
    metric: found.metric,
    source: MILESTONE_KINDS[found.measure] ?? 'Milestone',
    kc: null,
    ...dated(reached.getTime() > OSRS_LAUNCH ? reached : null, own),
  };
}

async function requireOwn({ supabase, authUser, womId }) {
  const id = Number(womId);
  if (!Number.isInteger(id) || id <= 0) throw new FavoriteError('Choose a character.', 400);
  const owned = await ownedCharacter({ supabase, authUser, womId: id, columns: 'wom_id, name, left_date' });
  if (!owned) throw new FavoriteError('That is not one of your characters.', 404);
  return owned.member;
}

/**
 * Save a character's favorite, replacing the one it had.
 *
 * @param {object} args
 * @param {object} args.supabase - service-role client
 * @param {{ id: string }} args.authUser - the caller, from supabase.auth.getUser(token)
 * @param {number|string} args.womId - one of the caller's characters
 * @param {object} args.pick - { kind: "drop", itemId, at?, source?, kc?, date? }
 *   or { kind: "milestone", name, metric, date? }
 * @returns {Promise<object>} the saved row
 * @throws {FavoriteError} with a message fit to show the member
 */
async function saveFavorite({ supabase, authUser, womId, pick, womApiKey, fetchImpl = globalThis.fetch, now = Date.now() }) {
  if (pick?.kind !== 'drop' && pick?.kind !== 'milestone') {
    throw new FavoriteError('Choose a drop or a milestone.', 400);
  }
  const member = await requireOwn({ supabase, authUser, womId });
  if (member.left_date) throw new FavoriteError(`${member.name} is not in the clan at the moment.`, 409);

  const check = pick.kind === 'drop' ? checkDrop : checkMilestone;
  const favorite = await check({ member, pick, fetchImpl, now, womApiKey });
  const { data, error } = await supabase
    .from('member_favorites')
    .upsert({ wom_id: member.wom_id, ...favorite, picked_at: new Date(now).toISOString() }, { onConflict: 'wom_id' })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

/** Remove a character's favorite. Fine when there is none. */
async function removeFavorite({ supabase, authUser, womId }) {
  const member = await requireOwn({ supabase, authUser, womId });
  const { error } = await supabase.from('member_favorites').delete().eq('wom_id', member.wom_id);
  if (error) throw error;
}

module.exports = { saveFavorite, removeFavorite, FavoriteError };
