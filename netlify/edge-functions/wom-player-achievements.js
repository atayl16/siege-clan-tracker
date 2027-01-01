import { checkAuth, unauthorizedResponse } from './_shared/auth.js';
import { womFetch, womError, jsonError, cachedJson } from './_shared/wom.js';

const TTL = 600; // 10 minutes, the same as wom-player

/**
 * Every milestone WOM has recorded for a player, newest first, for picking a
 * favorite. Fetched only when a member opens the picker's Milestones.
 *
 *   GET /api/wom-player-achievements?id=<members.wom_id>
 *
 * Resolves the username from the id first, as wom-player-events does.
 *
 * Returns [{ name, metric, at }]. at is null for one reached before WOM
 * tracked the player, which WOM dates 1970.
 */
export default async (request, _context) => {
  const { authorized, reason } = checkAuth(request);
  if (!authorized) {
    return unauthorizedResponse(reason);
  }

  const playerId = new URL(request.url).searchParams.get('id');

  // Digits only: it goes into the upstream path.
  if (!playerId || !/^\d+$/.test(playerId)) {
    return jsonError(400, 'Missing or invalid player ID');
  }

  try {
    const playerRes = await womFetch(`/players/id/${playerId}`);
    if (!playerRes.ok) return womError(playerRes);
    const player = await playerRes.json();
    if (!player?.username) {
      return jsonError(502, 'WOM returned no username for this player');
    }

    const res = await womFetch(`/players/${encodeURIComponent(player.username)}/achievements`);
    if (!res.ok) return womError(res);
    const achievements = await res.json();

    const milestones = (Array.isArray(achievements) ? achievements : [])
      .map(({ name, metric, createdAt }) => ({
        name,
        metric,
        at: new Date(createdAt).getTime() > 0 ? createdAt : null,
      }))
      .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.name.localeCompare(b.name));

    return cachedJson(milestones, { ttl: TTL, tag: `wom-player-achievements-${playerId}`, varyQuery: 'id' });
  } catch (error) {
    console.error('wom-player-achievements failed:', error);
    return jsonError(502, `Failed to reach WiseOldMan: ${error.message}`);
  }
};

export const config = {
  path: '/api/wom-player-achievements',
  cache: 'manual',
};
