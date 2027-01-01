import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

globalThis.Deno = { env: { get: (k) => (k === 'ALLOWED_ORIGIN' ? 'https://www.siege-clan.com' : undefined) } };

const { buildDrops } = await import('../_shared/drops.js');
const { default: dropsHandler } = await import('../runeprofile-drops.js');
const { default: milestonesHandler } = await import('../wom-player-achievements.js');

const req = (path, headers = { Origin: 'https://www.siege-clan.com' }) =>
  new Request(`https://www.siege-clan.com${path}`, { headers });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

const page = (name, ...items) => ({ name, items: items.map(([id, itemName, quantity = 1]) => ({ id, name: itemName, quantity })) });
const log = (...pages) => ({ tabs: [{ name: 'Any', pages }] });
const activity = (id, itemName, createdAt, type = 'new_item_obtained') => ({
  type,
  data: { itemId: id },
  enriched: { itemName },
  createdAt,
});

describe('buildDrops', () => {
  it('lists dated drops first, then items with no date, A to Z', () => {
    const drops = buildDrops(
      log(page('Zulrah', [1, 'Tanzanite fang'], [2, 'Magic fang'], [3, 'Jar of swamp', 0]), page('Vorkath', [4, 'Jar of decay'])),
      [activity(1, 'Tanzanite fang', '2026-12-17 08:46:09.066659')]
    );
    expect(drops).toEqual([
      { id: 1, name: 'Tanzanite fang', at: '2026-12-17 08:46:09.066659', pages: ['Zulrah'] },
      { id: 4, name: 'Jar of decay', at: null, pages: ['Vorkath'] },
      { id: 2, name: 'Magic fang', at: null, pages: ['Zulrah'] },
    ]);
  });

  it('counts a new item and its valuable drop moments later as one', () => {
    const drops = buildDrops(log(page('Zulrah', [1, 'Tanzanite fang'])), [
      activity(1, 'Tanzanite fang', '2026-12-17 08:46:09.066659', 'valuable_drop'),
      activity(1, 'Tanzanite fang', '2026-12-17 08:46:08.1'),
    ]);
    expect(drops).toHaveLength(1);
  });

  it('keeps a second drop of the same item moments later, and the date of the first', () => {
    const drops = buildDrops(log(page('Zulrah', [1, 'Tanzanite fang', 2])), [
      activity(1, 'Tanzanite fang', '2026-12-18 00:01:00', 'valuable_drop'),
      activity(1, 'Tanzanite fang', '2026-12-17 23:59:01', 'valuable_drop'),
      activity(1, 'Tanzanite fang', '2026-12-17 23:59:00'),
    ]);
    expect(drops).toEqual([
      { id: 1, name: 'Tanzanite fang', at: '2026-12-18 00:01:00', pages: ['Zulrah'] },
      { id: 1, name: 'Tanzanite fang', at: '2026-12-17 23:59:01', pages: ['Zulrah'] },
    ]);
  });

  it.each([
    ['before', ['valuable_drop', 'valuable_drop', 'new_item_obtained']],
    ['after', ['new_item_obtained', 'valuable_drop', 'valuable_drop']],
  ])('counts an entry RuneProfile repeats at the same moment once, listed %s the new item', (_, types) => {
    const drops = buildDrops(
      log(page('Zulrah', [1, 'Tanzanite fang'])),
      types.map((type) => activity(1, 'Tanzanite fang', '2026-12-17 08:46:09.066659', type))
    );
    expect(drops).toHaveLength(1);
  });

  it('keeps an undated entry when only a repeat of the item is dated', () => {
    const drops = buildDrops(log(page('Zulrah', [1, 'Tanzanite fang', 2])), [
      activity(1, 'Tanzanite fang', '2026-12-17 08:46:09', 'valuable_drop'),
    ]);
    expect(drops.map((d) => d.at)).toEqual(['2026-12-17 08:46:09', null]);
  });

  it('names sources that say something, and leaves the rest out', () => {
    const drops = buildDrops(
      log(
        page('Vorkath', [1, 'Vorki'], [2, 'Draconic visage']),
        page('King Black Dragon', [2, 'Draconic visage']),
        page('All Pets', [1, 'Vorki']),
        page('Slayer', [2, 'Draconic visage'], [3, 'Dark bow']),
        page('Miscellaneous', [4, 'Dragon warhammer'])
      ),
      [activity(5, 'Dragonfire shield', '2026-12-27 23:24:59', 'valuable_drop')]
    );
    expect(Object.fromEntries(drops.map((d) => [d.name, d.pages]))).toEqual({
      'Dragonfire shield': [],
      'Dark bow': ['Slayer'],
      'Draconic visage': ['Vorkath', 'King Black Dragon'],
      'Dragon warhammer': [],
      Vorki: ['Vorkath'],
    });
  });
});

describe('the favorite picker endpoints', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const answer = (routes) =>
    globalThis.fetch.mockImplementation(async (url) => {
      const [, reply] = Object.entries(routes).find(([part]) => url.includes(part)) ?? [];
      if (!reply) throw new Error(`unexpected ${url}`);
      return reply(new URL(url));
    });

  it('reads at most five pages of drops, and caches per name', async () => {
    let n = 0;
    answer({
      '/collection-log': () => json(log()),
      '/activities': () => json({ activities: [activity(++n, `Item ${n}`, '2026-12-17 08:46:09')], hasMore: true, nextCursor: `c${n}` }),
    });
    const res = await dropsHandler(req('/api/runeprofile-drops?username=Test%20Main'));
    expect(res.headers.get('Netlify-Vary')).toBe('query=username');
    expect(res.headers.get('Netlify-CDN-Cache-Control')).toMatch(/max-age=600/);
    const body = await res.json();
    expect(body.found).toBe(true);
    expect(body.drops).toHaveLength(5);
    const pages = globalThis.fetch.mock.calls.map(([url]) => new URL(url)).filter((url) => url.pathname.endsWith('/activities'));
    expect(pages.map((url) => url.searchParams.get('cursor'))).toEqual([null, 'c1', 'c2', 'c3', 'c4']);
  });

  it('answers found: false for a character without RuneProfile', async () => {
    answer({ '/collection-log': () => json({}, 404) });
    const res = await dropsHandler(req('/api/runeprofile-drops?username=Test%20Alt'));
    expect(await res.json()).toEqual({ found: false, drops: [] });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not cache half a list', async () => {
    answer({ '/collection-log': () => json(log()), '/activities': () => json({}, 429) });
    const res = await dropsHandler(req('/api/runeprofile-drops?username=Test%20Main'));
    expect(res.status).toBe(429);
    expect(res.headers.get('Netlify-CDN-Cache-Control')).toBeNull();
  });

  it('lists milestones newest first, with no date instead of 1970', async () => {
    answer({
      '/players/id/7': () => json({ username: 'test main' }),
      '/players/test%20main/achievements': () =>
        json([
          { name: '50 Zulrah kills', metric: 'zulrah', createdAt: '1970-01-01T00:00:00.000Z' },
          { name: '99 Cooking', metric: 'cooking', createdAt: '2026-01-01T00:00:00.000Z' },
          { name: '99 Sailing', metric: 'sailing', createdAt: '2026-12-01T00:00:00.000Z', playerId: 7 },
        ]),
    });
    const res = await milestonesHandler(req('/api/wom-player-achievements?id=7'));
    expect(res.headers.get('Netlify-Vary')).toBe('query=id');
    expect(await res.json()).toEqual([
      { name: '99 Sailing', metric: 'sailing', at: '2026-12-01T00:00:00.000Z' },
      { name: '99 Cooking', metric: 'cooking', at: '2026-01-01T00:00:00.000Z' },
      { name: '50 Zulrah kills', metric: 'zulrah', at: null },
    ]);
  });

  it('refuses bad input and other sites without calling anyone', async () => {
    expect((await dropsHandler(req('/api/runeprofile-drops?username=../../clans'))).status).toBe(400);
    expect((await dropsHandler(req('/api/runeprofile-drops?username=Test%20Main%20'))).status).toBe(400);
    expect((await milestonesHandler(req('/api/wom-player-achievements?id=7/gained'))).status).toBe(400);
    const elsewhere = { Origin: 'https://example.com' };
    expect((await dropsHandler(req('/api/runeprofile-drops?username=Test', elsewhere))).status).toBe(401);
    expect((await milestonesHandler(req('/api/wom-player-achievements?id=7', elsewhere))).status).toBe(401);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
