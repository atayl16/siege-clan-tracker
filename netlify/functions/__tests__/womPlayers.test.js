import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { fetchPlayer, fetchAchievements } = require('../utils/womPlayers.cjs');

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, body: null });
const snapshot = (xp) => ({ skills: { sailing: { experience: xp } } });

/** WOM stand-in: saved snapshot by id, fresh hiscores by username. */
function fakeWom({ saved, fresh, updateStatus = 200 }) {
  return vi.fn(async (url, { method } = {}) => {
    if (url.endsWith('/players/id/7')) {
      return saved === undefined
        ? json({ message: 'Not found' }, 404)
        : json({ id: 7, username: 'moonfern', latestSnapshot: { data: snapshot(saved) } });
    }
    if (url.endsWith('/players/moonfern') && method === 'POST') {
      return updateStatus === 200
        ? json({ id: 7, username: 'moonfern', latestSnapshot: { data: snapshot(fresh) } })
        : json({ message: 'Failed' }, updateStatus);
    }
    return json({}, 404);
  });
}

describe('fetchPlayer', () => {
  it('returns the saved snapshot without asking WOM to update', async () => {
    const fetchImpl = fakeWom({ saved: 100, fresh: 500 });
    await expect(fetchPlayer(7, { fetchImpl })).resolves.toEqual({ data: snapshot(100), updated: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns the fresh hiscores when forced, and says so', async () => {
    const fetchImpl = fakeWom({ saved: 100, fresh: 500 });
    await expect(fetchPlayer(7, { fetchImpl, force: true })).resolves.toEqual({ data: snapshot(500), updated: true });
  });

  it('falls back to the saved snapshot when WOM cannot update, and says that too', async () => {
    const fetchImpl = fakeWom({ saved: 100, updateStatus: 500 });
    await expect(fetchPlayer(7, { fetchImpl, force: true })).resolves.toEqual({ data: snapshot(100), updated: false });
  });

  it('returns no data for a player WOM does not know', async () => {
    const fetchImpl = fakeWom({});
    await expect(fetchPlayer(7, { fetchImpl, force: true })).resolves.toEqual({ data: null, updated: false });
  });
});

describe('a key WOM rejects', () => {
  const sent = (fetchImpl) => fetchImpl.mock.calls.map(([, { headers }]) => headers['x-api-key'] ?? null);
  const answer = (url) => json(url.endsWith('/achievements') ? [{ name: '99 Sailing' }] : { id: 7, username: 'moonfern' });

  it('is left out on a second try, for each request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async (url, { headers }) => (headers['x-api-key'] ? json({}, 403) : answer(url)));
    await expect(fetchAchievements(7, { apiKey: 'bad', fetchImpl })).resolves.toEqual([{ name: '99 Sailing' }]);
    expect(sent(fetchImpl)).toEqual(['bad', null, 'bad', null]);
    vi.restoreAllMocks();
  });

  it('is asked again only once, and only after a 403', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = vi.fn(async () => json({}, 403));
    await expect(fetchAchievements(7, { apiKey: 'bad', fetchImpl: refused })).resolves.toBeNull();
    expect(sent(refused)).toEqual(['bad', null]);

    const limited = vi.fn(async () => json({}, 429));
    await expect(fetchAchievements(7, { apiKey: 'good', fetchImpl: limited })).resolves.toBeNull();
    expect(sent(limited)).toEqual(['good']);
    vi.restoreAllMocks();
  });
});
