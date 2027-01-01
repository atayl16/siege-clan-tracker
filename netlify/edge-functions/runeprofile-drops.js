import { checkAuth, unauthorizedResponse } from './_shared/auth.js';
import { jsonError, cachedJson } from './_shared/wom.js';
import { rpFetch } from './_shared/runeprofile.js';
import { buildDrops } from './_shared/drops.js';

const TTL = 600; // seconds
// 50 drops a page, newest first. RuneProfile allows 30 requests a minute, and
// drops older than these are still listed, only without a date.
const MAX_PAGES = 5;
// OSRS names: up to 12 letters, digits, spaces, hyphens and underscores.
const USERNAME = /^[A-Za-z0-9 _-]{1,12}$/;

/** The character's latest dated drops, or the first response that failed. */
async function recentDrops(account) {
  const activities = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: '50', activityTypes: 'new_item_obtained,valuable_drop' });
    if (cursor) query.set('cursor', cursor);
    const res = await rpFetch(`${account}/activities?${query}`);
    if (!res.ok) return { failed: res };
    const body = await res.json();
    activities.push(...(body.activities || []));
    cursor = body.nextCursor;
    if (!body.hasMore || !cursor) break;
  }
  return { activities };
}

/**
 * The drops a member can pick a favorite from for one character. Fetched only
 * when they open the picker.
 *
 * A character without RuneProfile is a normal answer: { found: false }.
 *
 *   GET /api/runeprofile-drops?username=<rsn>
 */
export default async (request) => {
  // Keeps other sites from using this as a free relay. Not authentication:
  // the data is public RuneProfile data (see _shared/wom.js on caching).
  const { authorized, reason } = checkAuth(request);
  if (!authorized) return unauthorizedResponse(reason);
  // Not trimmed, for the same reason as in runeprofile-activity.js.
  const username = new URL(request.url).searchParams.get('username') || '';
  if (!USERNAME.test(username) || username !== username.trim()) {
    return jsonError(400, 'Missing or invalid username');
  }

  const options = { ttl: TTL, tag: 'runeprofile-drops', varyQuery: 'username' };
  const upstreamError = (res) => jsonError(res.status >= 500 ? 502 : res.status, `RuneProfile API Error: ${res.status}`);
  try {
    const account = `/accounts/${encodeURIComponent(username)}`;
    const log = await rpFetch(`${account}/collection-log`);
    if (log.status === 404 || log.status === 400) {
      await log.body?.cancel().catch(() => {});
      return cachedJson({ found: false, drops: [] }, options);
    }
    if (!log.ok) return upstreamError(log);
    const [logBody, recent] = await Promise.all([log.json(), recentDrops(account)]);
    if (recent.failed) return upstreamError(recent.failed);
    return cachedJson({ found: true, drops: buildDrops(logBody, recent.activities) }, options);
  } catch (error) {
    console.error('runeprofile-drops failed:', error);
    return jsonError(502, `Failed to reach RuneProfile: ${error.message}`);
  }
};

export const config = {
  path: '/api/runeprofile-drops',
  cache: 'manual',
};
